"""FastAPI HTTP boundary for the browser and stateless MCP transport."""

import asyncio
import json
import os
import re
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from pydantic import ValidationError
from starlette.datastructures import Headers

from .agent import Agent
from .catalog import ROOT, Problem, check
from .commerce import Commerce
from .store import Store, fresh, now
from .tools import Search, build_server, principal


def create_app(path=":memory:", provider=None, clock=now, *, database_url=None):
    store = Store(path, clock, database_url=database_url)
    service = Commerce(store)
    server = build_server(service)
    agent = Agent(server, service, provider)
    transport = StreamableHTTPSessionManager(
        server, stateless=True, json_response=True, max_request_body_size=131072
    )
    origin = (
        os.environ.get("PUBLIC_ORIGIN") or os.environ.get("RENDER_EXTERNAL_URL") or ""
    ).rstrip("/")

    @asynccontextmanager
    async def lifespan(app):
        try:
            async with transport.run():
                yield
        finally:
            if provider and hasattr(provider, "http"):
                await provider.http.aclose()
            store.db.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.store = store

    @app.exception_handler(Problem)
    async def bad(req, e):
        return JSONResponse({"error": str(e)}, status_code=e.status)

    class Boundary:
        def __init__(self, app):
            self.app = app

        async def __call__(self, scope, receive, send):
            if scope["type"] != "http":
                return await self.app(scope, receive, send)
            headers = Headers(scope=scope)
            host = headers.get("host", "")
            remote = bool(origin and host == urlparse(origin).netloc)
            allowed = origin if remote else "http://" + host

            async def secure(message):
                if message["type"] == "http.response.start":
                    message.setdefault("headers", []).extend(
                        [
                            (b"cache-control", b"no-store"),
                            (
                                b"content-security-policy",
                                b"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
                            ),
                            (b"x-content-type-options", b"nosniff"),
                        ]
                    )
                await send(message)

            if (
                not (remote or re.fullmatch(r"(localhost|127\.0\.0\.1|testserver)(:\d+)?", host))
                or headers.get("origin", allowed) != allowed
            ):
                return await JSONResponse({"error": "Invalid host or origin"}, 403)(
                    scope, receive, secure
                )
            scope["secure_cookie"] = remote and origin.startswith("https:")
            if scope["path"] == "/mcp":
                auth = headers.get("authorization", "").split()
                user = (
                    await store.run(store.resolve, auth[1], "mcp")
                    if len(auth) == 2 and auth[0].lower() == "bearer"
                    else None
                )
                if not user:
                    return await JSONResponse(
                        {"error": "Valid bearer token required"},
                        401,
                        headers={"WWW-Authenticate": "Bearer"},
                    )(scope, receive, secure)
                if scope["method"] != "POST":
                    return await JSONResponse(
                        {"error": "POST required"}, 405, headers={"Allow": "POST"}
                    )(scope, receive, secure)
                token = principal.set(user)
                try:
                    await transport.handle_request(scope, receive, secure)
                finally:
                    principal.reset(token)
                return
            await self.app(scope, receive, secure)

    app.add_middleware(Boundary)

    @app.get("/api/events")
    async def events(request: Request):
        cookie = request.cookies.get("twiggy", "")
        owner = await store.run(store.resolve, cookie, "web")
        check(owner, "Sign in again", 401)

        async def updates():
            last = None
            for tick in range(120):
                if await store.run(store.resolve, cookie, "web") != owner:
                    return
                state = await store.run(service.call, owner, "state")
                current = json.dumps(
                    {
                        "cart": state["cart"],
                        "orders": [
                            {"id": o["id"], "status": o["status"]} for o in state["orders"][:4]
                        ],
                    }
                )
                if current != last:
                    yield "data: " + current + "\n\n"
                    last = current
                elif tick % 6 == 0:
                    yield ": heartbeat\n\n"
                await asyncio.sleep(2.5)

        return StreamingResponse(
            updates(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"}
        )

    @app.post("/api/{action:path}")
    async def api(action: str, request: Request):
        check(
            request.headers.get("content-type", "").split(";")[0] == "application/json",
            "POST JSON required",
        )
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            check(len(raw) <= 8192, "Request too large")
        try:
            b = json.loads(raw or b"{}")
        except (ValueError, RecursionError):
            raise Problem("Invalid JSON")
        check(isinstance(b, dict), "Invalid input")
        if action == "eval/token":
            check(
                b.get("city") and b.get("diet") and isinstance(b.get("allergens"), list),
                "Provide city, diet and allergens",
            )
            data = fresh(dict(b, address=b.get("address") or f"Demo address, {b['city']}"))
            return {"token": await store.run(lambda: store.issue(store.create(data), "mcp"))}
        owner, cookie = await store.browser(request.cookies.get("twiggy", ""), action, b)
        if action in ("login", "logout", "signup"):
            action = "state"
        if action == "agent":
            check(
                isinstance(b.get("text"), str) and 0 < len(b["text"].strip()) <= 500,
                "Enter up to 500 characters",
            )
            response = StreamingResponse(
                agent.stream(owner, b),
                media_type="application/x-ndjson",
                headers={"X-Accel-Buffering": "no"},
            )
        else:
            if action == "mcp/token":
                result = {"token": await store.run(store.personal_token, owner)}
            elif action.startswith("group/"):
                result = service.group(owner, action, b)
            else:
                if action == "search_restaurants":
                    try:
                        b = Search.model_validate(b).model_dump(exclude_none=True)
                    except ValidationError:
                        raise Problem("Invalid search filters")
                result = await store.run(service.call, owner, action, b)
                if action == "chat":
                    if provider and result["items"]:
                        result = await provider.rank(result)
                    result["items"] = result["items"][:4]
                    result.setdefault("engine", "Local")
            response = JSONResponse(result)
        if cookie:
            response.set_cookie(
                "twiggy",
                cookie,
                max_age=2592000,
                secure=request.scope["secure_cookie"],
                httponly=True,
                samesite="strict",
            )
        return response

    @app.get("/healthz")
    async def health():
        # Report configuration only. Polling this endpoint must not keep Neon awake.
        return {"storage": "postgresql" if store.postgres else "sqlite"}

    @app.get("/")
    @app.get("/{file}")
    async def assets(file: str = "index.html"):
        if file in ("evaluation.json", "evaluation-live.json"):
            return FileResponse(ROOT / file)
        check(
            file
            in {
                "index.html",
                "app.js",
                "style.css",
                "art.js",
                "chat.js",
                "extras.js",
                "results.html",
                "results.js",
            },
            "Not found",
            404,
        )
        return FileResponse(ROOT / "public" / file)

    return app

"""Regression checks for Python-only runtime paths."""

import asyncio
import hashlib
import json

import httpx

from twiggy.catalog import ask, profile
from twiggy.provider import MODELS, Groq
from twiggy.store import Store, digest, fresh
from twiggy.web import create_app


def test_groq_fallback_and_retry_after():
    async def run():
        calls = []
        clock = [0]

        def send(request):
            calls.append(json.loads(request.content)["model"])
            assert request.headers["authorization"] == "Bearer sample"
            if len(calls) == 1:
                return httpx.Response(429, headers={"retry-after": "10"})
            return httpx.Response(
                200, json={"choices": [{"message": {"content": '{"ids":["D0002"]}'}}]}
            )

        g = Groq(lambda: "sample", httpx.MockTransport(send), lambda: clock[0])
        for t in (0, 9, 10):
            clock[0] = t
            r = await g.request("rank", {"menu": [{"id": "D0002"}]})
            assert r["ids"] == ["D0002"]
        await g.http.aclose()
        assert calls == [MODELS[0], MODELS[1], MODELS[1], MODELS[0]]

    asyncio.run(run())


def test_unavailable_models_and_invalid_ids():
    async def run():
        for code, expected in [(429, 2), (401, 1), (403, 1), (200, 2)]:
            calls = []

            def send(request, calls=calls, code=code):
                calls.append(request)
                return httpx.Response(
                    code, json={"choices": [{"message": {"content": '{"ids":["FAKE"]}'}}]}
                )

            g = Groq(lambda: "sample", httpx.MockTransport(send))
            data = ask("dosa", profile({}))
            assert await g.rank(data) == data
            if code == 429:
                assert await g.rank(data) == data
            assert len(calls) == expected
            await g.http.aclose()

    asyncio.run(run())


def test_untrusted_model_and_private_fields():
    async def run():
        def send(request):
            body = json.loads(request.content)
            assert b"Secret address" not in request.content
            if "tools" in body:
                assert all(t["function"]["name"] != "place_order" for t in body["tools"])
                message = {
                    "tool_calls": [
                        {
                            "function": {
                                "name": "add_to_cart",
                                "arguments": '{"dish_id":"D0001","quantity":2}',
                            }
                        }
                    ]
                }
            else:
                choices = json.loads(body["messages"][1]["content"])["menu"]
                message = {"content": json.dumps({"ids": [choices[-1]["id"]]})}
            return httpx.Response(200, json={"choices": [{"message": message}]})

        app = create_app(provider=Groq(lambda: "sample", httpx.MockTransport(send)))
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://localhost"
            ) as client,
        ):
            await client.post("/api/profile", json={"profile": {"address": "Secret address"}})
            session = None
            for text in ("show me dosa", "How much is the first one?", "yes"):
                r = await client.post("/api/agent", json={"text": text, "session": session})
                last = json.loads(r.text.splitlines()[-1])
                assert last["type"] == "done"
                session = last["session"]
            state = (await client.post("/api/state", json={})).json()
            assert state["cart"]["total"] == 0 and not state["orders"]

    asyncio.run(run())


def test_legacy_signin_and_persistence(tmp_path):
    async def run():
        path = tmp_path / "migration.db"
        db = Store(path)
        data = fresh({"city": "Bengaluru", "diet": "veg", "budget": 500})
        data["lines"] = {"D0001": 1}
        # Fixed fixture uses the previous Node application's salt and scrypt parameters.
        salt = "ab" * 16
        password = "test password"
        key = hashlib.scrypt(
            password.encode(), salt=salt.encode(), n=32768, r=8, p=3, maxmem=67108864, dklen=64
        )
        email = "legacy@example.test"
        db.db.execute(
            "INSERT INTO users VALUES(?,?,?,?,?)", ("legacy", email, salt, key, json.dumps(data))
        )
        db.db.execute(
            "INSERT INTO credentials VALUES(?,?,?,?)",
            (digest("a" * 64), "legacy", "web", db.clock() + 60000),
        )
        db.db.close()
        app = create_app(path)
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://localhost"
            ) as client,
        ):
            prev = await client.post(
                "/api/state", json={}, headers={"Cookie": "twiggy=" + "a" * 64}
            )
            assert prev.json()["email"] == email
            signed = await client.post("/api/login", json={"email": email, "password": password})
            assert signed.json()["cart"]["total"] == 343
            assert (await client.get("/.env")).status_code == 404
            assert (await client.get("/twiggy.db")).status_code == 404
            assert (
                await client.post("/api/state", json={}, headers={"Origin": "https://wrong.test"})
            ).status_code == 403

    asyncio.run(run())


def test_model_selects_mcp_search():
    async def run():
        def send(req):
            body = json.loads(req.content)
            if "tools" in body:
                message = {
                    "tool_calls": [
                        {
                            "function": {
                                "name": "search_restaurants",
                                "arguments": '{"request":"dosa"}',
                            }
                        }
                    ]
                }
            else:
                message = {
                    "content": json.dumps(
                        {"ids": [json.loads(body["messages"][1]["content"])["menu"][0]["id"]]}
                    )
                }
            return httpx.Response(200, json={"choices": [{"message": message}]})

        app = create_app(provider=Groq(lambda: "sample", httpx.MockTransport(send)))
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://localhost"
            ) as client,
        ):
            r = await client.post("/api/agent", json={"text": "a crisp savoury crepe"})
            done = json.loads(r.text.splitlines()[-1])
            assert done["items"] and all("Dosa" in x["name"] for x in done["items"])

    asyncio.run(run())

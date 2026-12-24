# Twiggy Genie architecture

Python 3.14 runs the entire application service. `server.py` starts Uvicorn. `twiggy/web.py` handles FastAPI routes, static files and the authenticated MCP transport. `twiggy/store.py` maintains compatible SQLite and PostgreSQL records. `twiggy/commerce.py` owns carts, groups, previews and orders. `twiggy/tools.py` defines the eight official Python SDK tools with Pydantic schemas. A request-scoped context variable carries the authenticated user into each tool. The web agent in `twiggy/agent.py` uses the SDK memory transport. `twiggy/provider.py` handles asynchronous Groq calls and `twiggy/catalog.py` handles local retrieval. JavaScript runs in the browser and optional external test clients only.

```mermaid
flowchart TD
  A[External assistant] -->|Bearer + Streamable HTTP| M["/mcp"]
  B[Browser] -->|HttpOnly cookie| C["/api/agent"]
  C -->|Propose a tool or rank eligible dishes| L[Groq with local fallback]
  C -->|SDK in-memory client| T[Typed MCP tools]
  M --> T
  B -->|Menu and manual checkout| D[Commerce service]
  T --> D
  D --> S[(PostgreSQL or local SQLite)]
  D --> F[Restaurant and dish JSON]
  D -->|Order progress and cart via SSE| B
```

## Identity and privacy

The server uses scrypt with random per-account salts. The credentials table maps hashes of high-entropy cookies or bearer tokens to a user ID, a credential kind and an expiry. The users table contains account metadata and a JSON aggregate for profile, quantities, pending preview and order snapshots. A guest can create an account retaining their bag. Evaluation users start isolated. Group invitations are separate, revocable capabilities that expire in 30 minutes and only permit viewing a restricted bag and contributing dishes. The host's address and checkout credentials are excluded.

## From utterance to order

Genie reads a cart via MCP and sends a compact context and tool schemas to Groq. The planner proposes a tool. Code resolves references against displayed choices, verifies the edit and can ask one question instead. Search combines deterministic filters and menu-derived character bigram matching. Ranking only rearranges eligible IDs. A shared provider cooldown respects rate limits and leaves local MCP execution available. Model outputs cannot set prices or status. Raw restaurant descriptions are excluded at ingestion.

The web stream emits tool progress, response fragments and bag updates. Order status derives from elapsed time in 30-second intervals. A same-origin event stream pushes changes. The estimated delivery time is a separate simulation based on prep plus distance at 25 km/h.

## Confirmation boundary

A PostgreSQL transaction with `SELECT FOR UPDATE` or a SQLite immediate transaction rereads one user's state for each tool, validates quantities, one kitchen, open status, city, diet, allergens and total, and commits only on success. Replacement runs inside that transaction. A preview generates a random ID tied to that user's pending bag and address. Edits invalidate it. Placement consumes it within five minutes. Above ₹2,000 a different ID replaces the first and requires another approval. Genie retains that ID server-side and only submits it for an affirmative turn after a preview. External clients must collect consent before supplying an ID. Possession of a preview ID alone cannot prove human consent outside the web app.

## Deployment limits

Run one process. With DATABASE_URL, a pool opens up to four PostgreSQL connections on demand. Each transaction holds one connection until commit or rollback. Profiles, carts and orders live in users.data, password hashes in users.password and token digests in credentials. PostgreSQL uses BYTEA for password hashes and BIGINT for millisecond expiries. Chat references, cooldowns and group invites are in memory and reset on restart. For SQLite only, mount a persistent /data volume for durable Docker use. A free deployment with ephemeral storage is suitable for synthetic demos only. Do not use real addresses or reused passwords. Add managed secrets, request limits at ingress, retention controls and monitoring before production use. Voice features depend on browser support and may use the browser vendor's speech services.


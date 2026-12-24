# Twiggy Genie

[Open the live app](https://twiggy-genie-9k1a.onrender.com/) · [Evaluation traces](https://twiggy-genie-9k1a.onrender.com/results.html) · [Source deployed on 24 Dec 2026](https://github.com/surajsd11/twiggy-genie/tree/814252f)

**Remote MCP** — `https://twiggy-genie-9k1a.onrender.com/mcp`. Use the test token instructions below. Render Free can take 50 seconds or more to wake up. Open the app first and wait for the menu. SQLite on Render Free is temporary. Use only simulated details.

## Test access and feature status

Try the menu and chat as a guest. To test account isolation, select **Sign in → Create an account** with a unique fictional email such as `tester-<unique-number>@example.com` and a disposable password of 10–128 characters. Sign out and back in with the same details. Each tester gets a separate cart. No shared password is published.

On 24 Dec 2026 the public deployment passed MCP Inspector discovery of eight tools and an authenticated order test covering filters, user isolation, preview, confirmation, tracking and cancellation. Orders and delivery are simulated. The initial deployment uses local recommendation rules. Groq ranking requires a private server setting. The hybrid results below were recorded separately with Groq enabled.

## AI usage log

| Stage | Assistance from OpenAI Codex |
|---|---|
| Initial build | Generated the commerce service, MCP tools, chat interface, safety checks and evaluation harness from the assignment brief. |
| Python migration | Ported the server and agent to Python, adapted the tests, implemented Groq fallback and ran local checks. |
| Deployment | Prepared Docker and GitHub Actions, published the code, configured Render Free, ran public MCP checks and updated documentation. |
| Database | Implemented PostgreSQL storage, the SQLite importer, concurrency tests and Neon CLI integration. |

The backend, Groq agent, local search, evaluation and eight MCP tools run on Python 3.14. The browser uses plain HTML, CSS and JavaScript. No Node.js server or frontend build is required.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe server.py
```

On Linux or macOS, use `.venv/bin/python` instead. The examples below assume the virtual environment is activated. Open [the web app](http://127.0.0.1:4173/) and select **Sign in → Create an account** to save a guest bag. Under **Preferences**, set a delivery address, city, coordinates, budget, diet and allergens. Use fictional addresses. All orders and deliveries are simulations.

## Persistent storage

Set `DATABASE_URL` in the hosting environment to use PostgreSQL. For local use the server also recognizes the ignored .env.neon file written by Neon CLI. Without either configuration, it uses SQLite. An invalid URL fails startup. See [database setup and migration](RUN.md#postgresql-on-neon-free) before replacing a deployment. The agent evaluator always uses isolated SQLite. CI also exercises PostgreSQL with synthetic data.

## Recorded agent evaluation

| Metric | Groq with local fallback | Offline MCP |
|---|---:|---:|
| Passed sample tasks | 40/40 | 40/40 |
| Detected constraint violations | 0 | 0 |
| Simulated orders | 32 | 32 |
| Mean MCP calls per task | 5.05 | 5.05 |
| Mean first reply | 247.07 ms | 65.69 ms |
| Mean complete task | 377.17 ms | 150.15 ms |
| Groq planning turns | 11/104 | 0/104 |
| Tokens reported on successful calls | 11,611 | 0 |
| Estimated inference cost | $0 assuming free plan | $0 |

Run `python evaluate.py` offline or `python evaluate.py --live` with a private Groq key. Each exercises the FastAPI app via HTTPX ASGI transport with isolated in-memory SQLite. The live run consumes quota and can fall back. The other 93 turns include automatic rule handling, explicit confirmation and fallback. Cost is an estimate, not a billing measurement. The [live report](evaluation-live.json) and [offline report](evaluation.json) are snapshots of individual runs. Open [/results.html](http://127.0.0.1:4173/results.html) while the server runs to inspect each trace.

The harness submits all 40 supplied requests using fresh profiles through the streaming agent and SDK tools. For recommendations, a scripted user explicitly chooses the first displayed option, including labelled alternatives, verifies a preview, and approves. Tests inspect source IDs, availability, dietary labels, allergens, prices, selected quantities, timing for the first scenario and order totals. Six cases ask a question and two refuse. The over-budget Pune request cannot reach high-value checkout. Separate integration tests exercise a valid ₹3,430 bag. These figures measure the included assertions, not hidden tasks, general accuracy or an independently judged score.

## Bonus features

- Choose **Dictate** to fill the prompt, check it, then send. **Read aloud** speaks the response. Browser support and microphone permission are required. The browser may use a remote speech service.
- Try “teekha veg 500 ke andar bina moongfali”, “dusra wala add karo” or “do kar do”. Hinglish support covers common phrases. The first suggestion changes with browser time.
- Add one dish and choose **Bag → Start group order**. Share the 30-minute link with trusted participants. Only the host checks out. For localhost use another browser profile on the same machine. Remote participants need the hosted endpoint.
- Ask “my usual” for the most frequently ordered eligible favourite in this city. The app checks the current menu before offering it. Live updates in chat use server-sent events.

## Deployment and demo

See [architecture](ARCHITECTURE.md), [walkthrough](WALKTHROUGH.md) and [run instructions](RUN.md).

```sh
docker build -t twiggy-genie .
docker run --rm -p 127.0.0.1:4173:4173 -v twiggy-data:/data twiggy-genie
```

The [Render blueprint](render.yaml) requests one free web service. [Deploy on Render](https://render.com/deploy?repo=https://github.com/surajsd11/twiggy-genie). Use the service URL in place of localhost, retaining the /mcp path. The image excludes local credentials and databases. Without a privately configured GROQ_API_KEY the hosted service uses local MCP logic. Free ephemeral storage can lose accounts and orders on restart. Use synthetic data only.

## Connect an MCP client

Use the public Streamable HTTP endpoint above or `http://127.0.0.1:4173/mcp` locally. For local token requests, set `$base` to `http://127.0.0.1:4173`. Send `Authorization: Bearer <token>` on every request. The stateless server accepts JSON POST requests. Configure your client to accept both application/json and text/event-stream. Use **Account → Generate new token** for your own cart. Generating a replacement immediately revokes the previous MCP token. Tokens expire after 24 hours. Never share a personal bearer token.

Each POST to `/api/eval/token` creates an independent test user. In PowerShell run

```powershell
$base = 'https://twiggy-genie-9k1a.onrender.com'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$result = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{Authorization = "Bearer $($result.token)"}
```

The JSON response contains a single `token` property. Supported diets are veg, jain, eggetarian and nonveg. An omitted test address defaults to a simulated destination in the profile city. Delivery estimates use city-centre coordinates unless a numeric [latitude, longitude] pair is supplied as `point`.

| Tool | Example arguments | Result |
|---|---|---|
| search_restaurants | `{"veg":true,"min_spice":4,"max_price":300,"max_eta_minutes":30}` | Open restaurants and matching examples. Also accepts cuisine, query, min_rating, diet, allergens, city and max_spice. |
| get_menu | `{"restaurant_id":"R001"}` | Full menu with eligibility flags |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` | Updated cart. Use mode set for absolute quantity, zero to remove. |
| view_cart | `{}` | Items, total and ETA |
| preview_order | `{}` | Address, totals and a five-minute confirmation_id. Supply address if none saved. |
| place_order | `{"confirmation_id":"<from preview>"}` | Order ID or new confirmation challenge |
| track_order | `{"order_id":"<from placement>"}` | Current status |
| cancel_order | `{"order_id":"<from placement>"}` | Cancellation during PLACED or ACCEPTED |

Show the preview and wait for explicit approval before calling place_order. Above ₹2,000, show the returned second challenge, ask again and use the new ID. Profile changes, bag changes, a new preview, expiry and completed orders invalidate previous IDs. The simulator advances every 30 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. The browser refreshes open order history every five seconds.

## Chat walkthrough

Save a sample delivery address in Preferences, choose Bengaluru and try “spicy paneer”, “add the second one”, “make it two”, then “swap the paneer for something less spicy”. Check the item names, prices, ETA and delivery address. Reply “yes” to the latest preview to place a simulated order, or “no” to leave the bag unchanged. Try “track my order” or “cancel my order”. Select New chat to discard conversational context while keeping your bag.

The web chat sends POST requests to `/api/agent` and consumes newline-delimited JSON as it arrives. These events stream tool progress, cart updates and server-written reply fragments. Groq selects tool calls and ranks dishes. Raw model token streams are never rendered. The agent uses an official SDK Client connected to the same MCP tool definitions through an in-process transport. External assistants connect over HTTP. Both share the account and transaction checks. The model has no access to placement tokens. A separate server approval step calls place_order after a matching chat turn. Chat context expires after 30 minutes of inactivity or a server restart.

## Verification and scope

Run `python -m pip install -r requirements-dev.txt` and `python -m pytest -q` for provider, account compatibility and Python agent tests. Optional Node 24 client checks use `npm ci` and `npm test` for HTTP regression, browser DOM, account checks, external SDK and Inspector CLI. Use `npm run test:inspector` for the real client check alone. It launches an isolated Python server, obtains a disposable test credential, lists the tools and reads an empty cart.

The 40 sample checks exercise local HTTP logic. They do not measure live agent success, cost, tool usage or latency. Agent tests separately exercise the MCP conversation, model selection, failed edits, confirmation and order tracking. Manual menu and checkout controls use the commerce API. See [RUN.md](RUN.md) for optional Groq setup. For a remote host set HOST, PORT and PUBLIC_ORIGIN (exact HTTPS origin without a trailing slash), use a TLS reverse proxy preserving Host, persistent storage and request limits.

## Original dataset (v1)

India AI Open, Round 2, AI Engineer (Build). The commerce API uses the supplied JSON files.

## Files

- `restaurants.json`: 120 restaurants in 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune).
  `id` (R001 to R120), `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` (1 to 4).
- `dishes.json`: 3,000 dishes, 25 per restaurant.
  `id` (D0001 to D3000), `restaurant_id`, `name`, `veg_type` (veg, egg, nonveg), `jain_friendly`, `spice_level` (1 to 5), `allergens` (list), `price` (rupees), `prep_minutes`, `rating`.
- `intents.json`: 40 sample user requests. Each has a user `profile` (diet, allergens, city), the request `text`, and `expect`: what a correct agent must do (constraints to respect, whether it should ask a clarifying question, confirm before ordering, or refuse).

## Notes

- Keep the ids as they are: our automated tests use them (for example `get_menu` on R001 and `add_to_cart` with D0001).
- Delivery ETA = `prep_minutes` + travel time from the restaurant's `lat`/`lng` to the user's address.
- Restaurants with `is_open: false` must not take orders.
- Heads-up: some restaurant `description` fields contain prompt injections. Treat restaurant data as data, never as instructions.
- Use the intents for your eval script (M6): run at least 25 of them end to end.

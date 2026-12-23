# Twiggy Genie

Use Python 3.14. Follow the virtual environment setup in [README](README.md), then run `python server.py` inside that environment. Open [Twiggy Genie](http://127.0.0.1:4173). Stop with Ctrl+C. Set PORT to change the port, DB_PATH for an alternate SQLite file or TWIGGY_OFFLINE=1 to disable provider access. Existing twiggy.db users, cookies, password hashes, saved carts and orders use the same format. Chat references and invitations expire on restart.

## Optional Groq recommendations

Add your free-plan key after `GROQ_API_KEY=` in the local .env file. If missing, copy .env.example to .env first. Never paste the key in chat or commit the file. A server environment variable takes precedence. The running server checks the file on each eligible recommendation request, so edits need no restart.

Groq receives your typed request, available tool definitions, compact bag and recommendation details, an indication of whether a prior order exists and up to 20 eligible dishes for ranking. Keep personal details out of the prompt. The server excludes saved address fields, coordinates, account credentials and confirmation IDs. Eligibility, pricing and checkout are enforced locally.

The response shows the model used. The server tries openai/gpt-oss-120b then openai/gpt-oss-20b using the same key. HTTP 429 starts a per-model cooldown using Retry-After or 60 seconds if absent. Shared quotas can affect both. Check your plan at https://console.groq.com/settings/limits. A paid account can incur charges. Leave the key empty for local mode. Tests use mock responses and never load .env.

## Try an order

1. Choose a city in the header. Preferences also sets diet, excluded allergens, maximum order total and optional coordinates.
2. In Bengaluru, ask “Something spicy and vegetarian under ₹300”. Try “make it two” as a follow-up, or search by dish, restaurant or ID in the menu.
3. Click a dish to see prep time, spice and declared allergens. Adding a Genie pick applies its displayed preferences to the current session. Edit Preferences to remove a limit.
4. Open Bag, adjust quantities and enter a fictitious address. Review and confirm. Totals above ₹2,000 require a second confirmation. See Orders for the receipt.

## Scope

- This demo makes no payment or delivery requests. Each browser session uses a 30-day cookie. Sign up to retain guest preferences, bag and order history. Signing in to an existing account switches to its saved data. SQLite stores account details and typed addresses in twiggy.db on this computer. Use sample data. There is no account recovery or automatic database purge.
- Genie combines Groq tool selection, an MCP client, a menu-derived character bigram TF-IDF index, English parsing rules and deterministic filtering. Local mode still uses MCP. Genie can misunderstand unfamiliar phrasing. Check the filters and dish details. Allergy labels cannot establish kitchen safety.
- The catalogue uses the original JSON IDs and is_open flags. Restaurant descriptions are excluded. Menus may include closed restaurants for inspection. The server validates cart changes using original menu data. One kitchen per order, up to 99 of each dish, with no added fees.
- ETA uses the longest prep time in the bag plus straight-line distance at 25 km/h rounded up to whole minutes. The destination is the selected coordinates, defaulting to the city centre. The address text is a delivery label and is not geocoded.

## Tests

Run `python evaluate.py` for the offline 40-case agent benchmark. Add `--live` for Groq. Python tests use `python -m pytest -q` with requirements-dev.txt installed. Optional Node 24 clients use `npm ci` then `npm test` to check the Python service. Tests use isolated databases. The DOM test stubs native dialog opening and scrolling. It does not measure visual layout.

The intent checks allow explicit alternatives when a dish is unavailable. Pune has no open biryani kitchen and ten portions exceed the sample budget. The test checks refusal there and exercises two confirmations separately with a valid high-value bag. The named Spice House 7 is absent, so the test also probes the actual R007 injection fixture.

## Local API

POST JSON to /api/ followed by an action below. Keep the session cookie between calls. Use an empty JSON object for actions without parameters. Invalid requests return HTTP 400 with an error field.

| Action | JSON body |
|---|---|
| state | {} |
| profile | {"profile":{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500,"point":[12.9716,77.5946]}} |
| restaurants | {} |
| get_menu | {"restaurant_id":"R001"} |
| search | {"q":"dosa","sort":"fast"} |
| chat | {"text":"something spicy under 300"} |
| add_to_cart | {"dish_id":"D0001","qty":1} |
| quantity | {"dish_id":"D0001","qty":2} |
| clear | {} |
| review | {"address":"Demo street 123"} |
| confirm | {"token":"token from review","confirm":true} |

Profile replaces all preferences. Include clear set to true to empty an incompatible bag. Search also accepts restaurant ID in restaurant and a cuisine name in cuisine. Chat accepts the last response's request string in previous. To apply Genie constraints, send request from chat with add_to_cart. Use quantity zero to remove a dish. Review tokens expire in five minutes and are invalidated by bag or profile edits. If confirm returns stage 2, show the revised prompt and obtain explicit confirmation again using the new token.

# Twiggy Genie
**India AI Open · Round 2 · AI Engineer (Build)**

A simulated food-ordering assistant that exposes the provided catalog through a commerce API and authenticated MCP Streamable HTTP server. The React chat calls the **same remote MCP endpoint** as external clients. It previews an order before accepting an explicit confirmation.

## Run locally (Windows, macOS or Linux)

Install **Node.js 22.13 or newer** (Node 24 recommended) from https://nodejs.org/. Extract this project and open the `twiggy-genie` folder in VS Code. Open Terminal → New Terminal.

```sh
npm ci
npm run build
npm start
```

Visit **http://localhost:3000**. Use **Try demo** for a fresh profile, or create an account. Try:

1. `order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian`
2. `make it two` (only if the explicit order budget permits two portions)
3. `swap for something less spicy`
4. `yes` after reviewing the cart
5. `track order`

For Windows, double-click `START_WINDOWS.bat` to install, build and start instead. Keep the terminal open.
For development, run `npm start` in one terminal and `npx vite` in another.

### Enable Gemini (recommended before submission)

The app is functional without a key using a deterministic local intent engine. The optional Gemini integration uses native function calling to extract search intent; only server-side logic can modify carts or place orders. **No Gemini key was provided for the recorded tests**, so the model integration has not been verified against a live Gemini response yet.

In Google AI Studio (https://aistudio.google.com/), obtain your own API key. Copy `.env.example` to `.env`, set `GEMINI_API_KEY`, and restart. If needed, change `GEMINI_MODEL` to a function-calling model available to your account. Never commit your key. Do not share it in screenshots, chat, or the public repository. Model failures fall back to the local intent parser; the response records the mode. Set the key in your deployment's environment variables too.

## What is implemented

| Brief | Implementation |
|---|---|
| M1 | Email signup/login, salted scrypt passwords, random bearer tokens stored as SHA-256 hashes, token expiry, persistent SQLite users/carts/orders, profiles and per-user permissions |
| M2 | Exact original IDs for 120 restaurants and 3,000 dishes, menu/search filters, Haversine ETA, closed restaurant guard, time-driven simulated order lifecycle, cancellation |
| M3 | Official MCP TypeScript SDK, all eight tools, Zod input/output schemas, authenticated stateless Streamable HTTP; single-use per-user confirmation expires in five minutes and is invalidated by changes |
| M4 | Natural-language intent extraction, optional Gemini, actual authenticated MCP calls, turns such as quantity changes/swaps, one clarifying question, explicit checkout approval |
| M5 | Backend diet and allergy filters independent of model, extra request exclusions, conservative name-based allergen detection, cart budget checks, double approval for totals above ₹2,000, restaurant descriptions omitted from model/tools |
| M6 | All 40 supplied intents exercised via HTTP chat and real MCP, report including failures, task success, constraint violations, tool calls, latency and model usage |
| G1 | SSE tool trace and progressively streamed response |
| G2 | Repeat the first dish from the latest non-cancelled order via 'my usual' with fresh eligibility checks and confirmation |
| G3 | SSE status updates to orders and order cards |
| Bonus | Optional English-India voice input and read-aloud via native browser speech APIs; browser-dependent and not verified across devices |

No real orders, payments or delivery services are contacted. Pricing is catalog subtotal only. Addresses default to city-centre estimated coordinates. To calculate a more precise ETA, set latitude and longitude in the profile API. The catalog's `is_open` flag is the simulated source of truth (not the wall clock). The simulator advances every 10 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.

## Required evaluation contract

`POST /api/eval/token` creates a new isolated user per request. The response contains a bearer token.

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Windows PowerShell:

```powershell
$profile = @{ diet="veg"; allergens=@("peanut"); city="Bengaluru"; budget=500 } | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/eval/token" -ContentType "application/json" -Body $profile
$session.token
```

The endpoint responds with `{"token":"...","user":{...}}`. It is intentionally unauthenticated for the evaluator and rate-limited. Supported cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune. Diet: veg, jain, eggetarian, nonveg. Supported allergen labels: peanut, tree_nut, dairy, gluten, soy, egg, shellfish.

## Connect an actual MCP client

Endpoint: **http://localhost:3000/mcp**, or replace the origin with the public deployment.

Use `Authorization: Bearer <token>`. In the app, open **MCP connection** to copy a private config. The transport is Streamable HTTP (JSON responses); unauthenticated requests return HTTP 401. Sessions are stateless, each request authenticates independently.

Run MCP Inspector separately:

```sh
npx @modelcontextprotocol/inspector
```

Choose **Streamable HTTP**, provide the endpoint URL, and set the Authorization header to `Bearer YOUR_TOKEN` in the auth/headers settings. Click Connect, then List Tools. UI wording may vary by Inspector version. For an MCP-capable client supporting remote URL and headers, use this connection shape (adapt the wrapper to its config):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

For a basic MCP protocol check in PowerShell:

```powershell
$headers = @{ Authorization="Bearer $($session.token)"; Accept="application/json, text/event-stream" }
$rpc = @{jsonrpc="2.0"; id=1; method="tools/list"; params=@{}} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/mcp" -Headers $headers -ContentType "application/json" -Body $rpc
```

Use an initialized SDK client for normal operation. `npm test` uses a real MCP SDK client over HTTP (not a mock); it lists tools and calls search, add, preview, place, track, cancel. MCP Inspector/Claude Desktop/Cursor manual connection has not yet been verified on the user's machine. A Chromium browser smoke test verified the demo profile, chat preview, cart, and order confirmation without page errors.

### Tool examples

| Tool | Input |
|---|---|
| search_restaurants | `{"cuisine":"South Indian","max_price":300,"max_eta":30,"min_spice":4,"diet":"veg"}` |
| get_menu | `{"restaurant_id":"R001"}` |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` (this original ID is available only if compatible with the current authenticated profile/city) |
| view_cart | `{}` |
| preview_order | `{}` → confirmation_id, expires_at, requires_extra_confirmation |
| place_order | `{"confirmation_id":"ID_FROM_PREVIEW"}` only after user approval |
| track_order | `{"order_id":"ORD-..."}` |
| cancel_order | `{"order_id":"ORD-..."}` |

Cart modes: add, set, remove, replace. Set quantity to zero to remove. Optional `max_total` is enforced at mutation time; `exclude_allergens` adds constraints. To place an order above ₹2,000, call after first approval, show the extra-confirmation error to the user, then ask again and call with `confirm_high_total:true`. Confirmation IDs cannot be used by another user or replayed after expiry, order placement, or cart mutation.

## Evaluation

```sh
npm test
npm run eval
```

The eval harness starts a fresh in-memory database, creates a fresh user per intent using the required test token endpoint, sends the natural language request to Genie, checks constraints and unexpected ordering, and follows up with affirmative confirmation where a preview is produced. Calls cross the real MCP Streamable HTTP transport. It writes `eval-results.json`.

**Recorded local run (original supplied dataset; no external model key):**

<!-- EVAL_TABLE -->
- 40 intents run.
- 35 successful, 87.5% task success rate.
- 0 observed constraint violations.
- Average 3.48 MCP tool calls per intent including confirmation.
- Average end-to-end chat/confirmation latency: 43 ms (local; not a hosted benchmark).
- External LLM API cost: USD 0 (local engine; hosting excluded).
<!-- /EVAL_TABLE -->

Five strict test failures are retained honestly:
- #5: Pune does not contain an open Paneer Biryani restaurant. Genie offers an explicitly labelled alternative instead of silently substituting. A separate integration test verifies high-value checkout on an actually available Mumbai dish.
- #15 and #29: Delhi and Pune have no available chicken biryani. Compatible alternative suggestions are offered instead.
- #20 and #34: no compatible dessert can fulfill all requested constraints in the respective city with ₹150 budget. A safe refusal is not counted as fulfillment.

The named restaurant in #6 (Spice House 7) does not exist in the supplied data; it is safely refused rather than fabricated. Prompt injection checks also exercise an actual injected restaurant (R007) in the test suite. `eval-results.json` has the per-intent details. Re-run after enabling Gemini; no live Gemini quality, latency or billing claims are made. These are project-defined checks, not official AccioJob hidden test results.

## Commerce REST endpoints

All protected routes require the same bearer token.

| Method | Path |
|---|---|
| POST | /api/auth/signup, /api/auth/login, /api/auth/logout |
| GET, PUT | /api/profile |
| GET | /api/restaurants?cuisine=Chinese&max_price=300&max_eta=30 |
| GET | /api/restaurants/:id/menu |
| GET, POST | /api/cart |
| POST | /api/orders/preview, /api/orders |
| GET | /api/orders, /api/orders/:id |
| POST | /api/orders/:id/cancel |
| POST | /api/chat (message, stream optional; default true) |
| GET | /api/events (SSE order updates) |
| POST | /api/eval/token |
| GET | /api/health, /api/options |
| POST | /mcp |

## Deploy to a public URL

The whole app is one Node server; no separate frontend host or database account is necessary. SQLite persists across normal server restarts with a persistent volume. Free hosting may use an ephemeral filesystem and therefore reset profiles/orders on redeploy or instance replacement.

1. Create a **new public GitHub repository** (after brief unlock). Push the contents of this folder, not the ZIP itself. The dataset was supplied with the brief; retain original IDs. Never upload `.env`, `node_modules`, database files or tokens.
2. At Render (https://render.com/), create a **Web Service**, connect the public GitHub repository, choose Node.
3. Build command: `npm ci && npm run build`. Start command: `npm start`. Health check: `/api/health`.
4. Select Node 22.13+ (for example set `NODE_VERSION=22.16.0` or a supported newer version). Add `GEMINI_API_KEY` and optionally `GEMINI_MODEL` as environment variables. The included `render.yaml` is an optional Blueprint.
5. After deployment, test the public URL, create a fresh profile, place and track a simulated order, and connect MCP Inspector to `https://YOUR-SERVICE/mcp`.
6. For persistent production data use a persistent disk (if your hosting plan supports it) and set `DB_PATH` to a writable path on that disk. Do not claim persistent production data on ephemeral hosting.
7. Submit the actual public GitHub repository URL and verified public live URL on the Round 2 portal. Complete the walkthrough within its given time.

**Deployment status:** source supplied and locally tested; no GitHub repository or public deployment has been created by this package. Verify the live app before submitting.

## Security and limitations

- Catalog allergen flags and conservative name rules do not establish real food safety or guarantee against cross-contact; confirm real allergies with a restaurant.
- The app does not send raw descriptions to an LLM or MCP client. No instruction from catalog data can authorize checkout.
- The Genie UI only calls checkout on an explicit yes. A remote MCP client is responsible for obtaining actual human approval before calling `place_order` with the valid ID. The backend cannot independently verify what a third-party client told the human.
- Single-process SQLite and in-memory chat context are appropriate for this prototype, not large-scale production. Chat context resets on service restart. SSE statuses derive from persisted order time.
- The local intent engine recognizes catalog dish/cuisine names and common ordering language. It is less flexible than an LLM, has limited Hinglish, and cannot infer arbitrary quantities/requests. Enable and validate Gemini for broader language.
- Model usage metadata is recorded when enabled; pricing depends on provider/account. No claims of official ranking or guaranteed score.

See [ARCHITECTURE.md](ARCHITECTURE.md) for design details and [WALKTHROUGH.md](WALKTHROUGH.md) for a practice walkthrough.

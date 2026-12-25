# Architecture

## Main flow

```mermaid
flowchart TD
    U[User / React Genie] --> A[Express REST & SSE API]
    E[External MCP client] --> M[MCP Streamable HTTP /mcp]
    A --> G[Genie orchestration]
    G --> P[Local intent parser / Gemini function-call planner]
    P --> G
    G -->|Authenticated MCP SDK client on loopback| M
    M --> T[Eight typed tools]
    T --> C[Commerce service & server-side guardrails]
    A --> C
    C --> D[(SQLite users sessions carts previews orders)]
    C --> J[Original restaurant and dish JSON]
    C --> S[Order simulator based on creation timestamp]
    S --> A
```

One server hosts the Vite-built React UI and the API under the same HTTPS origin in production. The web agent uses the actual MCP HTTP endpoint, not a different copy of the business rules. The remote server uses the official TypeScript SDK from JavaScript. Stateless requests authenticate independently with the user's bearer token; SDK validates schemas; shared service repeats critical checks.

## File map

| Path | Role |
|---|---|
| server/index.js | Express routes, authentication, rate limiting, error handling, SSE, static app hosting |
| server/commerce.js | SQLite, profile/password/token, original catalog, filters and distance, carts and checkout, order lifecycle |
| server/mcp.js | Tool definitions with Zod schemas, registration, real MCP server and client |
| server/agent.js | Session state, search-intent parsing, tool orchestration, explicit approval, multi-turn edits |
| server/model.js | Optional Gemini native function call for search-intent fields; no order tools are given to the model |
| src/main.jsx | React authentication, profile, chat, streaming trace, cart, catalog, order tracking |
| src/styles.css | Responsive layout and visual system |
| data/*.json | Original brief dataset |
| test/smoke.test.js | HTTP/MCP integration, safety and multi-turn tests |
| scripts/eval.js | Repeatable 40-intent evaluation |
| eval-results.json | Actual last evaluation results |

## Auth and persistence

```
users(id, email UNIQUE, password_scrypt_with_salt, profile_json)
sessions(token_hash PRIMARY KEY, user_id FK, expires)
carts(user_id PRIMARY KEY FK, items_json, revision)
previews(id PRIMARY KEY, user_id FK, revision, expires, used, high_checked)
orders(id PRIMARY KEY, user_id FK, data_json, created, cancelled)
```

A 256-bit random session token is returned once, and only its SHA-256 hash is stored. Passwords use scrypt with random salt and constant-time comparison. Every protected API and MCP operation derives the user ID from the token, never from an arbitrary caller-supplied user ID. Order reads/cancellations and preview IDs are explicitly scoped to that user. Evaluator accounts are random and isolated. SQLite foreign keys and WAL are enabled.

## Search and safety

The original dataset retains exact restaurant and dish IDs. Server-side search checks city, open status, cuisine, optional name, price, rating, spice, dietary preference, allergen exclusions and maximum ETA. Travel is estimated using the Haversine distance, a 1.2 route multiplier and 24 km/h travel speed. Total ETA = prep time + rounded-up travel estimate. User location can be supplied as coordinates; otherwise city center is used. Profile constraints cannot be weakened by model-proposed search criteria. Additional turn allergies are unioned with profile allergies; conservative name checks reject obvious ingredients even where uncertain catalog flags omit them.

Restaurant descriptions are deliberately omitted from returned data. The LLM receives the user request, minimal profile and current structured filter context only. Restaurant data cannot instruct the model to place an order. Actual mutation and placement use the same service checks irrespective of the source of the call.

## Confirmation state

```
EMPTY / EDITABLE CART
   → preview_order → PREVIEWED (revision + expiry + user)
   → explicit YES → standard place_order
                 → high-value first approval → ask again
                    → explicit second YES → place_order
   → cart edit / profile edit → previous preview invalid
   → checkout → used confirmation, clear cart, persisted order
```

A confirmation ID is random, bound to the user and exact cart revision, usable once, and valid for five minutes. At placement, backend rechecks each dish and cart contents. The >₹2,000 gate records a first placement attempt and rejects it even if a caller prematurely passes the high-total boolean. Only a second request with `confirm_high_total` can place. The web agent calls the second request only after a second affirmative chat message. The remote client must ensure genuine human approval itself.

## Simulator and streaming

Order status is derived from elapsed time following placement: each 10-second interval advances a stage, with a maximum of DELIVERED. Cancellation is allowed before OUT_FOR_DELIVERY. SSE sends order changes every three seconds to the authenticated UI. Chat SSE emits tool start/completion traces, then readable response chunks and a final structured result. Text is produced by orchestration, not raw LLM token streaming.

## Deployment design

One Node 22.13+ service, built React assets, persisted SQLite optional disk. The provided Render setup does not require Vercel or MongoDB and is intentionally simpler for a solo deadline. Persistent storage on free plans may not be available. Production hardening would add managed database, distributed locks/rate-limiting, durable chat state, encrypted/HttpOnly cookie session option, structured observability and stronger consent proofs for external clients.

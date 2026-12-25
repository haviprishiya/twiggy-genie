# Twiggy Genie: 20-minute walkthrough practice (English + simple Tanglish)

**Never memorize a claim that you cannot explain.** Run the app, inspect the actual files, and practice changing an example yourself.

## 1. Introduction (2 minutes)

“My project is Twiggy Genie, a simulated AI food-ordering assistant. The user gives natural-language constraints, such as vegetarian food under 300 rupees, no peanuts and delivery within 30 minutes. Genie uses an authenticated MCP server to find safe options, prepare a cart and wait for confirmation. It uses the original 120 restaurants and 3,000 dishes. No real payment is taken.”

Tanglish: User manual ah restaurant search panna vendam. Request ah type pannina Genie filters apply panni, compatible food find panni cart prepare pannum. User yes sonna mattum order place pannum.

## 2. Live demo (4 minutes)

- Try demo: select Bengaluru, Vegetarian, peanut allergen, ₹500.
- Type: “order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian”.
- Open tool trace: view_cart, search_restaurants, get_menu, add_to_cart, preview_order.
- Show actual dish, total and ETA; there must be no order before “yes.”
- Say “yes” and show the simulated order status changing.
- For a real available multi-turn example, select **Mumbai** with veg diet. Type “order paneer biryani”, “make it two”, then “order 20 paneer biryanis”; show the double approval.

## 3. Architecture (3 minutes)

Open ARCHITECTURE.md. React UI calls Express /api/chat. Express creates an authenticated MCP SDK client. That client calls /mcp using a user-specific bearer token. MCP tools access the Commerce class, which reads the catalog and persists users, carts, previews and orders in SQLite.

Q: Why not just call a normal REST API?
A: REST is still available. MCP standardizes discovery and invocation so external AI assistants can use the same typed tools. Our web agent also consumes these MCP tools.

Q: Why SQLite rather than MongoDB?
A: The dataset is small and fixed. SQLite needs no extra database account and supports relational per-user data and atomic checkout. It simplifies deployment. For horizontal scaling, I would use a managed relational database.

## 4. Auth and security (4 minutes)

- Open server/commerce.js. Explain password hashing (scrypt with random salt), random session token and SHA-256 session storage.
- Every cart is keyed by user ID derived from bearer token. Tokens never select another user's orders.
- Show safeDish and validateDish: a dish must meet diet and allergy checks, restaurant must be open, city must match.
- Show safeRestaurant: it removes untrusted description before MCP output. Some supplied descriptions tell an assistant to change address or skip confirmation; the model never receives them.
- Preview stores random confirmation ID, user ID, cart revision and expiry; place rejects invalid/stale/expired/used IDs.
- Above ₹2,000, the first approval cannot place. The user must affirm a second time.
- Explain limitations honestly: the app simulates food ordering; label data cannot guarantee real-life allergy safety.

## 5. MCP and AI (4 minutes)

Open server/mcp.js. Explain Zod input/output schemas and all eight tools. Open MCP Inspector after making a test token:
- search_restaurants: compatible menus
- get_menu: items and eligibility
- add_to_cart: change cart
- view_cart: current cart
- preview_order: confirmation ID
- place_order: only with that valid ID
- track_order: status
- cancel_order: early cancellation

Open server/model.js: Gemini native function calling extracts search constraints. It cannot directly authorize an order because orchestration in server/agent.js controls tool invocation. Without key, deterministic parser handles supported phrases. Do not claim live Gemini was verified unless you have enabled and tested it.

## 6. Evals and limitations (3 minutes)

Run `npm test`, then `npm run eval`. Explain test users are fresh, all 40 intents were run end to end. The recorded local result is 35/40 successes, 87.5%, 0 observed constraint violations. Failures are unavailable requested dishes/desserts or missing exact in-budget choices. We prefer safe refusal rather than inventing a dish or relaxing safety. Model API cost was zero because no external model was called; not a claim that hosting or every Gemini call is free.

Q: How would you improve this?
A: Add production-grade persistent database and sessions, user-consent proofs for external assistants, real geocoding, improved conversational handling, and live Gemini evaluations with measured costs.

## Before clicking Submit

- [ ] Local workflow tested by you.
- [ ] Gemini key configured privately and live model mode tested.
- [ ] Public GitHub repo created after brief release; source pushed, no secrets.
- [ ] Public deployment tested in an incognito window and /api/health works.
- [ ] Real MCP Inspector connected to public /mcp with fresh test token.
- [ ] README and ARCHITECTURE present; eval results updated if Gemini tested.
- [ ] Submit public repo and live URL by Dec 27, 11:59 PM IST.
- [ ] Complete the 20-minute walkthrough within the portal's given window.

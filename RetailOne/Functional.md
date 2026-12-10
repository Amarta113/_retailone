# Functional Requirements — RetailOne

> Historical assessment: this file describes the starter code before the product implementation. See README.md and the current source for the implemented behavior.

## 1. Overview

RetailOne is intended to help supermarket customers find products and check availability in one selected store. The requirements describe a customer chat assistant in English, Urdu, and Roman Urdu, plus a protected dashboard where store managers maintain product data. The code currently shows a marketing page and a partial server setup; the assistant and dashboard are not implemented. (Sources: README.md; app/app/page.tsx; server/app.js.)

- **Users:** Visitors, customers, and sellers or store managers. Whether “seller” and “store manager” are separate roles is unclear. (Source: README.md.)
- **Problem:** Customers need quick, store-specific product answers, and managers need a way to keep product information current. (Source: README.md.)

## 2. How the System Is Organized

| Folder or file | Purpose |
| --- | --- |
| app/app/ | Next.js page entry point, root layout, CSS, and favicon. (Sources: app/app/page.tsx; app/app/layout.tsx; app/app/globals.css.) |
| app/components/ui/landing/ | Marketing navigation, hero, sample chat, and feature cards. (Sources: app/components/ui/landing/Navbar.tsx; app/components/ui/landing/hero/index.tsx; app/components/ui/landing/hero/features/index.tsx.) |
| app/components/ui/button.tsx | Reusable button component; the landing page does not use it. (Sources: app/components/ui/button.tsx; app/app/page.tsx.) |
| app/lib/ | Small utility export for class names. (Source: app/lib/utils.ts.) |
| app/public/ | SVG starter assets. (Sources: app/public/file.svg; app/public/globe.svg; app/public/next.svg; app/public/vercel.svg; app/public/window.svg.) |
| server/ | Express entry point and server package manifest. (Sources: server/app.js; server/package.json.) |
| server/middleware/ | Intended middleware area; auth.js is empty. (Source: server/middleware/auth.js.) |
| README.md | Intended product requirements. (Source: README.md.) |
| superstore_products.csv | Sample product catalog data. No source file imports it yet. (Source: superstore_products.csv; app/app/page.tsx; server/app.js.) |

- **Frontend entry point:** app/app/page.tsx renders the landing page. app/app/layout.tsx wraps it. (Sources: app/app/page.tsx; app/app/layout.tsx.)
- **Server entry point:** server/app.js is started by the server package script and uses port 8000. (Sources: server/app.js; server/package.json.)

## 3. Configuration & Environment

All actual environment values are ***REDACTED***. The table lists names and intended roles only. No current project source reads the four root .env keys directly. (Sources: .env; server/.env.example; server/app.js; README.md.)

| Key | Purpose | Where Used | Required? |
| --- | --- | --- | --- |
| GROQ_API_KEY | Intended Groq model access. Value: ***REDACTED***. | Declared in .env; Groq is named in README.md; no code reference. | Planned assistant: likely yes. Current landing page: no. |
| MONGODB_USERNAME | Intended MongoDB account name. Value: ***REDACTED***. | Declared in .env; MongoDB Atlas is named in README.md; no code reference. | Planned database: unclear if MONGODB_URI already includes credentials. |
| MONGODB_PASSWORD | Intended MongoDB password. Value: ***REDACTED***. | Declared in .env; no code reference. | Planned database: unclear. |
| MONGODB_URI | Intended MongoDB connection address. Value: ***REDACTED***. | Declared in .env; MongoDB Atlas is named in README.md; no code reference. | Planned database: likely yes. Current code: no. |
| CLERK_PUBLISHABLE_KEY | Intended Clerk public application key. Value: ***REDACTED***. | Declared in server/.env.example; no explicit code read. | Planned sign-in: likely yes. Current landing page: no. |
| CLERK_SECRET_KEY | Intended Clerk server key. Value: ***REDACTED***. | Declared in server/.env.example; Clerk middleware is called in server/app.js. | Planned sign-in: likely yes. |

- **Referenced but missing from both env files:** FRONTEND is read by the CORS setup in server/app.js to choose the allowed browser origin. Its value and loading method need to be documented. (Sources: server/app.js; .env; server/.env.example.)
- **Before running:** The current static Next.js page has no direct env dependency. Environment values alone cannot make the Express server run: it imports undeclared packages and references an undefined router. The planned assistant will need valid database, model, and authentication settings. (Sources: app/app/page.tsx; app/package.json; server/app.js; server/package.json; README.md.)
- **Secret handling:** app/.gitignore excludes env files only within app/. The inventory found no root .gitignore, so the root .env needs explicit protection before this folder is committed to Git. (Sources: app/.gitignore; .env.)

## 4. Data Files (CSV)

- **File:** superstore_products.csv. It has 106 data rows, 20 columns, 106 unique product IDs, and 13 categories. The file contains product records, not customer records. No code currently reads it. (Source: superstore_products.csv; app/app/page.tsx; server/app.js.)
- **Identity and grouping columns:** product_id, name, brand, category, subcategory, pack_size. (Source: superstore_products.csv.)
- **Price columns:** price_pkr, discount_percent, sale_price_pkr. PKR denotes the currency used by this file. The precise discount rounding rule is not specified. (Source: superstore_products.csv.)
- **Product facts:** aisle, country_of_origin, halal, vegetarian, shelf_life_days, storage, ingredients, description, tags. (Source: superstore_products.csv.)
- **Availability:** stock_status and stock_qty. The sample has 88 “In Stock,” 12 “Low Stock,” and 6 “Out of Stock” rows. All out-of-stock rows have quantity zero. The rule for “Low Stock” is unclear. (Source: superstore_products.csv.)

| First three rows | Product | Base / sale price (PKR) | Discount | Aisle | Stock |
| --- | --- | --- | --- | --- | --- |
| SKU0001 | Olper's Full Cream UHT Milk | 340 / 306 | 10% | A1 | In Stock, 165 |
| SKU0002 | Nestlé MilkPak Full Cream Milk | 335 / 335 | 0% | A1 | In Stock, 77 |
| SKU0003 | Dayfresh Low Fat Milk | 325 / 292 | 10% | A1 | Low Stock, 10 |

The rows above contain no apparent personal information. Other columns for these rows are present in superstore_products.csv. (Source: superstore_products.csv.)

- **Current data flow:** CSV → no application reader → no user-facing output.
- **Intended data flow:** CSV upload → validate rows → attach them to the manager's store → save products → index searchable fields → answer questions from that store's data. The steps are described or implied by README.md, but none is implemented. (Sources: README.md; superstore_products.csv; server/app.js.)

## 5. Functional Requirements (the core)

### FR-1: Public landing page

- **What it does:** Shows the product idea, a sample chat, and six feature cards. This is implemented as static page content. (Sources: app/app/page.tsx; app/components/ui/landing/hero/index.tsx; app/components/ui/landing/hero/features/index.tsx.)
- **Who uses it:** Any visitor.
- **Inputs:** A browser request for the home page; no product data.
- **Steps (happy path):** 1. Open the home page. 2. Next.js renders the navbar, hero, and feature cards.
- **Outputs:** A marketing page with a sample conversation.
- **Edge cases / errors:** The sample avatar file is absent. The sample input is read-only; the action buttons have no handlers. Some navbar links point to missing section IDs or a missing auth route. (Sources: app/components/ui/landing/Navbar.tsx; app/components/ui/landing/hero/index.tsx; app/public/.)
- **Depends on:** Next.js, React, Tailwind CSS, and icon packages listed in app/package.json.
- **Source files:** app/app/page.tsx; app/app/layout.tsx; app/app/globals.css; app/components/ui/landing/Navbar.tsx; app/components/ui/landing/hero/index.tsx; app/components/ui/landing/hero/features/index.tsx.

### FR-2: Customer and seller sign-in

- **What it does:** The requirements call for sign-up and sign-in with customer and seller roles. This is planned; it is not working in the current code. (Sources: README.md; app/components/ui/landing/Navbar.tsx; server/app.js.)
- **Who uses it:** Customers and sellers or store managers.
- **Inputs:** Account details and Clerk configuration, as intended by README.md and server/.env.example.
- **Steps (happy path):** 1. A user selects sign-in or registration. 2. Clerk verifies the account. 3. The app assigns or reads the user's role. Steps 2 and 3 are not implemented.
- **Outputs:** A verified user session and role, when built.
- **Edge cases / errors:** The navbar points to /api/auth, but no matching route exists. Role assignment and failed-login behavior are unspecified. (Source: app/components/ui/landing/Navbar.tsx.)
- **Depends on:** Clerk keys, frontend Clerk setup, and server-side authorization.
- **Source files:** README.md; app/components/ui/landing/Navbar.tsx; server/app.js; server/.env.example; server/middleware/auth.js.

### FR-3: Store creation during seller onboarding

- **What it does:** A seller should create a store during onboarding. This is specified but not implemented. (Source: README.md.)
- **Who uses it:** Sellers or store managers.
- **Inputs:** A verified seller and store details; the required store fields are not specified.
- **Steps (happy path):** 1. Sign in as a seller. 2. Enter store details. 3. Save the store and link it to the seller.
- **Outputs:** A store that customers can select.
- **Edge cases / errors:** Duplicate store names, ownership checks, and empty stores need rules.
- **Depends on:** FR-2 and a store data model.
- **Source files:** README.md; server/app.js.

### FR-4: Product maintenance

- **What it does:** A manager should create, edit, delete, and toggle product availability. This is specified but not implemented. (Source: README.md.)
- **Who uses it:** Sellers or store managers.
- **Inputs:** Product fields such as name, price, aisle, and stock from a dashboard or CSV.
- **Steps (happy path):** 1. Open the manager dashboard. 2. Change a product in the manager's store. 3. Save it and refresh its search data.
- **Outputs:** Updated store product information.
- **Edge cases / errors:** Validation, duplicate product IDs, price changes, stock rules, and deletion behavior need decisions.
- **Depends on:** FR-2, FR-3, a database, and FR-6.
- **Source files:** README.md; superstore_products.csv.

### FR-5: Bulk product upload

- **What it does:** A manager should import many products from CSV. This is specified but not implemented. (Source: README.md.)
- **Who uses it:** Sellers or store managers.
- **Inputs:** A CSV shaped like superstore_products.csv and a selected store.
- **Steps (happy path):** 1. Upload a CSV. 2. Validate headers, types, and product IDs. 3. Save accepted rows for that store. 4. Refresh the search index.
- **Outputs:** Imported products and an import result showing accepted and rejected rows.
- **Edge cases / errors:** The rules for duplicate IDs, partial imports, missing columns, and file size are unclear.
- **Depends on:** FR-2, FR-3, FR-4, and FR-6.
- **Source files:** README.md; superstore_products.csv.

### FR-6: Product indexing

- **What it does:** The requirements call for automatic embeddings and indexing so product questions can find relevant records. This is specified but not implemented. (Source: README.md.)
- **Who uses it:** Managers indirectly after edits; customers indirectly during search.
- **Inputs:** Product records belonging to one store.
- **Steps (happy path):** 1. A product is saved. 2. Its searchable text is prepared. 3. An embedding and search index entry are created or updated.
- **Outputs:** Searchable product data for the correct store.
- **Edge cases / errors:** Index failure, stale results, deletion, and re-indexing rules are unspecified.
- **Depends on:** FR-4 or FR-5, MongoDB Atlas Vector Search, and an embedding provider as intended by README.md.
- **Source files:** README.md; superstore_products.csv; .env.

### FR-7: Selected-store multilingual chat

- **What it does:** A customer should ask about one selected store in English, Urdu, or Roman Urdu and receive a streamed answer grounded in that store's data. This is specified but not implemented. (Source: README.md.)
- **Who uses it:** Signed-in customers, according to the detailed use case in README.md.
- **Inputs:** Customer message, selected store, product data, and a model service.
- **Steps (happy path):** 1. Sign in and choose a store. 2. Send a question. 3. Search that store's products. 4. Stream a grounded answer.
- **Outputs:** Chat text with relevant product facts.
- **Edge cases / errors:** Unsupported wording, no matching product, empty store, model outage, and cross-store leakage need defined behavior.
- **Depends on:** FR-2, FR-3, FR-6, and FR-8.
- **Source files:** README.md; app/components/ui/landing/hero/index.tsx; .env.

### FR-8: Hybrid product search and details

- **What it does:** Search should combine word matching and semantic matching, then show product details. This is specified in README.md; no search code exists. (Source: README.md.)
- **Who uses it:** Customers through chat.
- **Inputs:** A question and the selected store's product records.
- **Steps (happy path):** 1. Interpret the question. 2. Search only the selected store. 3. Return relevant products with price, pack size, and available facts.
- **Outputs:** Matching product details, or a clear no-match answer.
- **Edge cases / errors:** Similar product names, misspellings, multilingual terms, and ranking rules are unspecified.
- **Depends on:** FR-3, FR-4, and FR-6.
- **Source files:** README.md; superstore_products.csv.

### FR-9: Stock and aisle lookup

- **What it does:** Customers should ask whether a product is available and where it is located. This is specified; no lookup endpoint exists. (Sources: README.md; superstore_products.csv.)
- **Who uses it:** Customers.
- **Inputs:** Product name or ID, selected store, stock_status, stock_qty, and aisle.
- **Steps (happy path):** 1. Find the product in the selected store. 2. Read its latest stock and aisle fields. 3. State availability and location.
- **Outputs:** A stock answer and aisle or section detail.
- **Edge cases / errors:** Zero stock, low stock, stale data, and products with no aisle need rules.
- **Depends on:** FR-4, FR-7, and FR-8.
- **Source files:** README.md; superstore_products.csv.

### FR-10: Live inventory sync

- **What it does:** The marketing page says stock levels update across channels. No sync source, timing, or implementation is defined. Treat this as an unconfirmed requirement. (Source: app/components/ui/landing/hero/features/index.tsx.)
- **Who uses it:** Customers and managers, if built.
- **Inputs:** An external or manager-controlled stock source; unclear.
- **Steps (happy path):** 1. Receive a stock change. 2. Save it. 3. Show the new value in product answers. The trigger and delay are unclear.
- **Outputs:** Current stock data.
- **Edge cases / errors:** Conflicting updates, delays, and disconnected systems are unspecified.
- **Depends on:** FR-4 and FR-9.
- **Source files:** app/components/ui/landing/hero/features/index.tsx; superstore_products.csv.

### FR-11: Demand insights

- **What it does:** The marketing page says managers can spot customer demand trends. No report, event capture, or dashboard code exists. Treat this as an unconfirmed requirement. (Source: app/components/ui/landing/hero/features/index.tsx.)
- **Who uses it:** Store managers, if built.
- **Inputs:** Customer questions and product/stock data; exact inputs are unclear.
- **Steps (happy path):** 1. Capture demand signals. 2. Summarize trends. 3. Show them to the manager. These steps need owner confirmation.
- **Outputs:** Demand insights, format unspecified.
- **Edge cases / errors:** Privacy, empty data, and misleading trends need rules.
- **Depends on:** FR-7 and a reporting design.
- **Source files:** app/components/ui/landing/hero/features/index.tsx.

No source or requirement in this folder describes cart, checkout, payments, order placement, email, SMS, or a voice interface. These are not included as current functional requirements. (Sources: README.md; app/app/page.tsx; server/app.js.)

## 6. User Roles & Permissions

| Role | Can Do | Cannot Do |
| --- | --- | --- |
| Visitor | View the current landing page. (Source: app/app/page.tsx.) | Use a working assistant or dashboard; neither exists yet. (Sources: app/app/page.tsx; server/app.js.) |
| Customer | Planned: sign in, choose one store, and ask product questions. (Source: README.md.) | Planned protected manager edits are outside the customer role; enforcement is not implemented. (Sources: README.md; server/middleware/auth.js.) |
| Seller / store manager | Planned: create a store and maintain its products. (Source: README.md.) | Cross-store administration rules are not specified. (Source: README.md.) |

## 7. Data Model (plain English)

No database models or collections are implemented in the source. The following entities are inferred from README.md and superstore_products.csv:

- **User:** A person with a customer or seller role. Clerk is the intended identity provider. (Sources: README.md; server/app.js.)
- **Store:** A seller-created supermarket that a customer selects before chatting. One seller-to-store rule is not specified. (Source: README.md.)
- **Product:** A store item identified in the CSV by product_id, with category, price, aisle, dietary facts, and stock. The CSV has no store ID, so upload must assign one. (Sources: README.md; superstore_products.csv.)
- **Search entry:** An indexed representation of a product for semantic search. Its exact fields and storage are not defined. (Source: README.md.)
- **Question/answer:** A customer message and assistant reply. Storage and retention are not specified. (Source: README.md.)

Relationship list: a seller manages a store; a store has products; a customer selects one store; a question searches that store's products. These are intended relationships, not implemented database constraints. (Source: README.md.)

## 8. External Integrations

| Integration | Why it appears | Current state |
| --- | --- | --- |
| Clerk | Planned account sign-in and roles. (Sources: README.md; server/.env.example.) | Express middleware is imported; no complete auth flow or role checks. (Sources: server/app.js; server/middleware/auth.js.) |
| MongoDB Atlas with Vector Search | Planned product storage and semantic search. (Source: README.md.) | No MongoDB package or connection code. (Sources: server/package.json; app/package.json; server/app.js.) |
| Groq API | Planned chat model and embeddings, as stated in the requirements. (Sources: README.md; .env.) | No Groq package or API call. (Sources: server/package.json; app/package.json; server/app.js.) |
| Unicorn Studio script | Decorative effect on the landing page. (Source: app/app/layout.tsx.) | Loaded from a CDN in the browser. (Source: app/app/layout.tsx.) |
| Unsplash | Allowed remote image host in Next.js configuration. (Source: app/next.config.ts.) | No current product image integration is visible. (Sources: app/next.config.ts; app/app/page.tsx.) |

Payments, email, SMS, and external inventory/POS services have no visible integration in this folder. (Sources: README.md; app/package.json; server/package.json.)

## 9. Non-Functional Notes (light)

- **Devices:** README.md targets current Chrome on desktop and mobile. The landing page uses responsive CSS classes. (Sources: README.md; app/components/ui/landing/hero/index.tsx.)
- **Performance:** Streaming chat is a requirement, but there is no chat implementation or measured latency. (Source: README.md.)
- **Security:** Express configures CORS and Clerk middleware, but no route protection or role checks are implemented. The root .env contains keys and has no root ignore rule in this folder. (Sources: server/app.js; server/middleware/auth.js; .env; app/.gitignore.)
- **Logging and backup:** The server logs only its startup message in source. No backup process is specified. (Sources: server/app.js; README.md.)
- **Tests:** No test source files are present. The server test script is a placeholder. (Sources: server/package.json; app/package.json.)
- **Current server startup:** A clean install lacks declared cors and cookie-parser packages, and userRouter is undefined. (Sources: server/app.js; server/package.json.)

## 10. Assumptions & Open Questions

- Is this document meant to describe the product vision or only features ready for the first release? README.md specifies more than the code implements. (Sources: README.md; app/app/page.tsx; server/app.js.)
- Should the final app use a separate Express server, or Next.js server routes as the operating-environment section suggests? (Sources: README.md; server/app.js; app/package.json.)
- Does every customer need to sign in before chatting? The detailed use case says yes, but the landing page shows an open sample chat. (Sources: README.md; app/components/ui/landing/hero/index.tsx.)
- How many stores may one seller own, and who may edit each store? (Source: README.md.)
- Is superstore_products.csv seed data, a sample upload, or the initial live catalog? No code consumes it. (Sources: superstore_products.csv; server/app.js.)
- What is the exact low-stock threshold, and how should sale prices be rounded? (Source: superstore_products.csv.)
- Does MONGODB_URI already contain credentials, or should MONGODB_USERNAME and MONGODB_PASSWORD be combined with it? (Source: .env.)
- Which Groq model and embedding service are intended, and how will multilingual search be evaluated? (Sources: README.md; .env.)
- What is the source and update delay for the advertised live inventory sync? What does “demand insights” mean in measurable terms? (Source: app/components/ui/landing/hero/features/index.tsx.)
- Should voice interaction, carts, checkout, orders, or payment be added later? They are not specified in this folder. (Sources: README.md; app/app/page.tsx; server/app.js.)

## 11. Glossary

- **SKU:** A product identifier such as SKU0001 in the CSV. (Source: superstore_products.csv.)
- **PKR:** Pakistani rupees, the currency named by the CSV price columns. (Source: superstore_products.csv.)
- **CSV:** A table-like text file used here to hold product rows. (Source: superstore_products.csv.)
- **Embedding:** A numeric representation of text intended for similarity search. The requirements call for embeddings; no implementation exists. (Source: README.md.)
- **Vector Search:** A search method intended to find related product text in MongoDB Atlas. (Source: README.md.)
- **Hybrid search:** Search that combines matching approaches; the exact ranking method is not defined. (Source: README.md.)
- **Roman Urdu:** Urdu written using Latin letters, listed as a supported customer language. (Source: README.md.)

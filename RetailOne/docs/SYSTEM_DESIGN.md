# RetailOne System Design

This document describes the current implementation of RetailOne: its service boundaries, data model, request and background workflows, and operational constraints. It is an architecture reference, not a promise of features that are not implemented. For local setup see [README.md](./README.md); authentication details are in [AUTH.md](./AUTH.md), and chat/retrieval details are in [PIPELINE.md](./PIPELINE.md).

## 1. Product scope

RetailOne is a store-specific product and policy question-answering application. A seller can create a store, maintain its catalog, import products from CSV, and publish policy/FAQ documents. An authenticated shopper can browse stores and ask questions in English, Urdu, or Roman Urdu by typing or speaking.

The assistant reports catalog facts and published policies; it is not an ordering, checkout, payment, delivery-booking, or inventory transaction system. Availability is the last value recorded by a seller, not a real-time reservation or guarantee.

## 2. System context and deployment topology

```text
 Shopper / Seller browser
          |
          | HTTPS / same-origin requests
          v
 Next.js web app (app/, port 3000)
          |
          | rewrite: /api/v1/* -> 127.0.0.1:8000/api/v1/*
          v
 Express API (server/, loopback port 8000)
     |          |             |
     |          |             +--> OpenRouter
     |          |                    chat completion and speech transcription
     |          |
     |          +--> Local multilingual embedding model
     |                 cached under server/.cache
     |
     +--> MongoDB
           accounts, stores, catalog, knowledge, and limited usage records
```

In the configured local/single-host topology, the browser talks to Next.js, and Next.js forwards API traffic to an Express process bound to loopback. The OpenRouter key is server-side only. MongoDB Atlas provides the database and vector-search indexes. The first local embedding-model use may download model files, which are cached on disk.

The Next.js app does not directly connect to MongoDB or OpenRouter. Its API helper sends same-origin requests with cookies to `/api/v1`. The rewrite is configured in `app/next.config.ts`; the API listens on `127.0.0.1` by default.

## 3. Main components

| Component | Responsibility |
| --- | --- |
| `app/app/` | Next.js routes for landing, sign-in/up, store discovery, store chat, and seller dashboard. |
| `app/components/product/` | Client-side auth, catalog management, chat rendering, SSE handling, and voice capture/transcript review. |
| `app/lib/api.ts` | Same-origin JSON/multipart API helper and shared frontend types. |
| `server/app.js` | Express setup, `/api/v1` routes, request validation, auth/role checks, rate limits, SSE response, and error mapping. |
| `server/lib/auth.js` | Password hashing, session-cookie lifecycle, current-user lookup, and seller-role middleware. |
| `server/lib/db.js` | MongoDB connection/configuration and collection index initialization. |
| `server/lib/products.js` | Product normalization, CSV parsing, public product projection, and background embedding-index worker. |
| `server/lib/search.js` | Store-scoped lexical/vector product candidate retrieval and demo catalog ranking. |
| `server/lib/knowledge.js` | Policy file validation, chunking, revision lifecycle, visibility, and policy retrieval. |
| `server/lib/embeddings.js` | Local 384-dimensional multilingual embeddings and Atlas vector-search index management. |
| `server/lib/agent.js`, `retrieval.js`, `ai.js` | Evidence tools, bounded agent orchestration, OpenRouter requests, and answer streaming. |
| `server/lib/voice.js` | Audio validation, language mapping, and transcription-provider request. |
| `server/lib/demo.js` | Development-only in-memory demo store and cached CSV product catalog. |

The code is a small modular monolith: the Next.js UI and Express API are separate processes, while API features share one Node.js service and one MongoDB database. There is no message broker or separate indexing service; product embeddings run in a scheduled background worker within the API process.

## 4. Data model and database design

MongoDB is the system of record for normal registered accounts and seller-managed stores. The database name comes from the path in `MONGODB_URI`, falling back to `retailone` if no database name is present. `db.js` initializes the indexes below when it connects. The demo catalog is an intentional exception: it is loaded from the project CSV and held in process memory, not persisted in MongoDB.

### Collections

| Collection | Document shape and purpose |
| --- | --- |
| `users` | MongoDB `_id`; normalized `email`; `passwordHash` (`scrypt` format); `role` (`customer` or `seller`); `createdAt`. |
| `sessions` | `tokenHash` (SHA-256 of the cookie token), string `userId`, and `expiresAt`. The raw session token is not stored. |
| `stores` | MongoDB `_id`; `slug`; `name`; `description`; string `ownerId`; `createdAt`. A seller may own multiple stores. |
| `products` | MongoDB `_id`; string `storeId`; store-local `productId`; product data; `createdAt`/`updatedAt`; embedding vector and indexing state. |
| `knowledgeSources` | One current document per store/source: `storeId`, `sourceId`, `revisionId`, `title`, `fileName`, `format`, original extracted `text`, `version`, `visibility` (`draft`/`public`), `chunkCount`, and timestamps. |
| `knowledgeChunks` | Searchable pieces of a source revision: `storeId`, `sourceId`, `revisionId`, `chunkIndex`, `title`, `version`, `visibility`, `text`, 384-value `embedding`, and `updatedAt`. |
| `chatEvents` | Minimal demand-insight event: `storeId`, source-card product IDs in `productIds`, and `createdAt`. It does not store the question or answer. |
| `voiceUsage` | When OpenRouter returns a cost, records `userId`, language, model, `costUsd`, duration in seconds, and `createdAt`. It does not store audio or transcript text. |

### Product fields

Product records include `productId`, `name`, `brand`, `category`, `subcategory`, `packSize`, `pricePkr`, `discountPercent`, `salePricePkr`, `aisle`, `countryOfOrigin`, `halal`, `vegetarian`, `shelfLifeDays`, `storage`, `ingredients`, `stockStatus`, `stockQty`, `description`, and `tags`. Numeric values and text lengths are normalized/validated by the API. A zero quantity forces `Out of Stock`; stock state is also checked when the assistant reports availability.

Search-index state is stored on the product as `embedding`, `embeddingStatus` (`pending`, `ready`, or `failed`), `embeddingAttempts`, and `embeddingRetryAt`. These are internal and omitted from the public product projection.

### Indexes and tenancy keys

| Collection | Index | Purpose |
| --- | --- | --- |
| `users` | Unique `{ email: 1 }` | Prevent duplicate accounts. |
| `sessions` | TTL `{ expiresAt: 1 }`, `expireAfterSeconds: 0` | Eventual cleanup of expired sessions; API checks expiry on reads too. |
| `stores` | Unique `{ slug: 1 }` | Stable, unique store route. |
| `products` | Unique `{ storeId: 1, productId: 1 }` | Product IDs are unique within a store, not globally. |
| `products` | `{ storeId: 1, category: 1 }` | Store/category query support. |
| `chatEvents` | `{ storeId: 1, createdAt: -1 }` | Recent store-scoped demand events. |
| `knowledgeSources` | Unique `{ storeId: 1, sourceId: 1 }` | Store-scoped source identity. |
| `knowledgeChunks` | Unique `{ storeId: 1, sourceId: 1, revisionId: 1, chunkIndex: 1 }` | Unique chunk within a specific document revision. |
| `knowledgeChunks` | `{ storeId: 1, visibility: 1, sourceId: 1 }` | Store/visibility/source filtering. |

Atlas vector-search indexes are also managed by the application:

* `product_vector` on `products.embedding`, with 384 cosine dimensions and a `storeId` filter.
* `knowledge_vector` on `knowledgeChunks.embedding`, with 384 cosine dimensions and `storeId`, `visibility`, and `sourceId` filters.

Vector indexes can be missing, building, or unavailable. Keyword retrieval remains available as a fallback; a healthy vector index is an enhancement and is not required for normal keyword product matches.

### Data ownership and relationships

```text
users (seller) 1 ---- N stores
stores         1 ---- N products       unique within store: (storeId, productId)
stores         1 ---- N knowledgeSources
knowledgeSources 1 -- N knowledgeChunks (one active revision searched)
stores         1 ---- N chatEvents
users          1 ---- N sessions
```

References between collections use string IDs in application-level filters rather than declared MongoDB foreign keys. Store resolution supplies the `storeId` used by product and knowledge queries; seller write paths also compare the store `ownerId` with the signed-in user. Knowledge search additionally checks that a chunk still belongs to the source's current public revision before returning it.

## 5. Authentication, authorization, and request boundaries

* Registration normalizes email and accepts passwords from 10 to 128 characters. Passwords are salted `scrypt` hashes; login compares derived keys with `timingSafeEqual`.
* A successful login/registration issues a random 32-byte token in the `retailone_session` HTTP-only, `SameSite=Lax` cookie (secure in production), with a seven-day lifetime. MongoDB stores the token hash for normal users. Demo sessions are memory-only.
* `requireUser` protects app data routes. Seller-only routes additionally require the `seller` role and a store-owner match.
* Shopper product/store/chat access is authenticated. Policy search exposes only public evidence; draft policy documents are seller-only.
* The server rejects requests marked `Sec-Fetch-Site: cross-site`. The browser uses same-origin credentials through Next.js.
* Login/register attempts are limited to 30 per IP per ten-minute process-local window. Authenticated chat, voice, and knowledge search limits are respectively 20, 10, and 30 per user per minute. These in-memory limits reset on restart and are not shared across instances.

These are application-level controls; deployment must preserve a same-origin HTTPS boundary and keep port 8000 private in the documented topology. Email verification, password reset, and account recovery are not implemented.

## 6. API surface

All API routes are under `/api/v1`. Unless noted, routes require a signed-in user.

| Method and path | Purpose / access |
| --- | --- |
| `GET /health` | MongoDB ping and vector-index status; returns degraded/503 when unavailable. |
| `POST /auth/register`, `POST /auth/login` | Create/sign in an account; return user and session cookie. |
| `GET /auth/me`, `POST /auth/logout` | Resolve or end the current session. |
| `GET /stores`, `POST /stores` | List stores; seller creates a store. |
| `GET /stores/:slug` | Resolve store details. |
| `GET /stores/:slug/products` | List catalog products for the selected store. |
| `POST /stores/:slug/products` | Owner seller adds a product. |
| `PATCH /stores/:slug/products/:productId`, `DELETE ...` | Owner seller edits/deletes a product. |
| `POST /stores/:slug/import` | Owner seller imports a CSV (maximum 5,000 rows). |
| `GET /stores/:slug/knowledge/search` | Search public policy evidence. |
| `GET /stores/:slug/knowledge` and `GET .../:sourceId` | Owner seller lists/previews sources. |
| `POST /stores/:slug/knowledge`, `PUT .../:sourceId` | Owner seller creates/replaces a policy/FAQ source. |
| `PATCH /stores/:slug/knowledge/:sourceId/visibility`, `DELETE .../:sourceId` | Owner seller publishes/drafts/deletes a source. |
| `POST /stores/:slug/chat` | Authenticated shopper chat, streamed as server-sent events. |
| `POST /voice/transcribe` | Authenticated audio transcription. |
| `GET /stores/:slug/insights` | Owner seller demand counts from recent chat events. |

The API uses JSON for ordinary requests and multipart form data for CSV and knowledge/audio uploads. The global JSON body limit is 1 MB; upload handlers have their own limits.

## 7. Core workflows

### 7.1 Seller account to managed store

1. Seller signs up with the seller role or signs in. The API hashes credentials, creates a session, and sends the cookie.
2. The dashboard resolves `/auth/me`, then loads stores and displays only stores whose `ownerId` matches the seller.
3. Store creation validates name/description, derives a normalized slug with a random suffix, and stores the seller ID as owner.
4. On opening a store manager route, the UI verifies the current role and owner before exposing the management view. The API repeats the authorization check for every write.

### 7.2 Product entry and CSV import

Manual create/edit normalizes product fields and writes a document scoped by `storeId`. The unique store/product index prevents duplicate IDs in a store. CSV import validates required headers (`product_id`, `name`, `category`, `price_pkr`, `stock_qty`), rejects duplicate IDs in the file, and bulk-upserts by `(storeId, productId)`. Reimporting an ID updates its data rather than creating a second product.

Search-text changes clear any old vector and mark the product pending. Create/import also schedules indexing. A single API-process worker ensures the product vector index, reads pending records in batches up to 100, embeds searchable product text locally, and updates the record only if its version (`updatedAt`/status) has not changed mid-flight. Failures are retried up to three attempts with increasing delays. Keyword search can still return products while embedding/index setup is unavailable.

### 7.3 Policy/FAQ source lifecycle

1. Seller uploads a UTF-8 `.txt` or `.md` file (up to 32 KB) and supplies a title.
2. The API validates the file, splits text into chunks (up to 900 characters, 100-character overlap; maximum 64 chunks), embeds the chunks, then creates the source and chunk records.
3. A new source starts as `draft`, so it is private and excluded from shopper answers. The seller can preview it.
4. Publishing updates source and current chunks to `public`. A replacement produces a new revision and increments the version while preserving existing visibility. Only the new current revision is returned by retrieval.
5. Deletion removes the source and its chunks.

Policy retrieval combines lexical ranking and, when ready, vector candidates. It filters by store and public visibility, then validates each hit against the current source revision. If no public evidence supports the question, the assistant says it does not know rather than using drafts or fabricating a policy.

### 7.4 Typed shopper question and answer

1. Shopper selects a store, enters a question (2-1,000 characters), and chooses English, Urdu, or Roman Urdu answer language.
2. The UI posts question, up to six recent conversation messages, and language choice to the store chat endpoint.
3. The API authenticates, applies the per-user chat limit, resolves the store, and selects either the normal MongoDB-backed agent or the development demo path.
4. The normal agent determines whether product evidence, policy evidence, or both are needed. It calls store-scoped retrieval tools: `search_products`, `get_product_availability`, and `search_store_knowledge`. Product lookup returns candidates; current price/stock are then read directly from the selected store's product records. Policy lookup uses published/current revisions only.
5. The agent is bounded to four tool calls, 60 seconds, 350 answer tokens, 4,096 answer bytes, and 8,192 bytes per compacted tool result. Product answers are buffered and checked against verified products before they are emitted. Missing evidence leads to a fixed “not found / do not know” response.
6. Express streams `products`, `tool`, `token`, `sources`, `done`, and possibly `error` events. The browser incrementally renders text, lookup status, cards, and source metadata. If the AI fails before any text is emitted, the API can return the closest catalog products with an explicit AI-unavailable message; a mid-stream failure is reported as potentially incomplete.
7. Normal agent requests append a `chatEvents` record with store ID, source-card product IDs, and timestamp. Raw questions and assistant text are not persisted by this log.

The normal product retriever combines weighted lexical matches with multilingual vector search when ready. If no initial candidates are found, it may ask the configured chat model to expand the query into English supermarket search terms and retry lexical matching. The demo uses local lexical matching and a small Roman Urdu alias map instead.

### 7.5 Voice question

1. The browser requests microphone access and records audio for at most 30 seconds. Supported server formats include WebM, WAV, Ogg, MP4, and MPEG; the multipart upload limit is 8 MB.
2. The browser sends the recording and explicit language selection to `/voice/transcribe`. The API sends audio to OpenRouter's Whisper transcription model; English maps to `en`, Urdu and Roman Urdu map to `ur`.
3. The transcript is returned to the browser for review and editing. Roman Urdu may arrive in Urdu script, so the shopper can rewrite it in Latin letters. Transcripts are not submitted to chat automatically.
4. On explicit send, the corrected text enters the same chat/retrieval path as typed questions, with the selected language controlling answer script.
5. Optional spoken output uses the browser's speech synthesis. If no suitable voice exists, text and sources remain available. Cancel aborts the active recording/request/speech.

Raw audio and transcripts are not stored by the application. When provider usage includes a cost, only usage metadata is persisted for normal users; demo usage is logged to the server process.

### 7.6 Seller insights

The chat path stores product IDs represented in returned source cards, not the question content. The insights endpoint reads up to 500 most recent events for that store, counts product mentions and returns the event count plus the top five product IDs. It is an approximate demand signal based on sourced products, not a full conversation history or analytics warehouse.

## 8. Development demo path

When enabled outside production, the demo login verifies credentials from `server/.demo-account.json`; the file holds a password hash. Demo user/session state is process-local. Its fixed store (`retailone-demo`) and products are loaded/cached from `superstore_products.csv`, so browsing that catalog does not require MongoDB. Demo access is customer/read-only and cannot manage stores, products, or policies.

Demo chat differs from the normal agent: it ranks the CSV locally and asks the configured chat model to answer using those product records. It has no MongoDB retrieval tools, policy corpus, seller management, or current inventory lookup. Do not treat demo data as a live seller catalog.

## 9. Reliability, security, and known constraints

* Product vector search is optional; lexical product matching is the fallback. Policy retrieval always has lexical ranking over public chunks, with vector search as an additional candidate source.
* Product embeddings are generated in the API process. A process restart interrupts in-flight work; pending/eligible failed records can be picked up on startup. The local model cache should be persistent or be allowed to download again.
* Rate limiting and demo sessions are per-process memory state. Multiple API replicas would not share counters or demo sessions; production multi-instance deployment needs shared session/limit state and a coordinated indexing strategy.
* There are no explicit foreign keys or MongoDB multi-document transactions. Knowledge writes use compensating chunk cleanup and revision checks, but operations span source and chunk collections.
* Chat history is sent by the browser for context and bounded before provider calls; it is not stored as a conversation log. Product questions can produce fallback catalog cards if the AI service fails.
* Provider calls can fail due to missing key, credits, rate limits, model access, network, or timeouts. Error responses are intentionally surfaced; do not expose the server key to the browser.
* Atlas vector-search indexes require Atlas support and time to build. Check the health endpoint and service diagnostic when vector status is not ready.
* No order flow, payment integration, live POS/inventory sync, email verification, or password reset is implemented.

## 10. Configuration and operational checks

The server reads the project-root `.env`. The configured keys are `OPENROUTER_API_KEY`, `MONGODB_URI`, `MONGODB_USERNAME`, and `MONGODB_PASSWORD`; use a provider spending limit and keep secrets out of source control. The API defaults to port 8000 on loopback; Next.js defaults to port 3000 and rewrites `/api/v1` to that API address.

Useful checks:

* `npm test` from `server/` runs the API/unit tests.
* `npm run lint` and `npm run build` from `app/` validate the frontend.
* `node scripts/check-services.js` from `server/` checks API, MongoDB, product counts, embedding state, and vector-index availability without printing credentials.
* `node scripts/check-services.js --live` performs small paid OpenRouter checks; use only when the configured key and spending limit are appropriate.

For a public deployment, terminate HTTPS at the public entry point, preserve the same-origin rewrite, keep Express private, review MongoDB network access, set provider budgets, protect secrets, and provide persistent/recoverable operation for database and model-cache dependencies.

## 11. Test coverage map

The server test suite is organized by behavior: `foundation.test.js` covers shared foundations, `product-and-auth.test.js` covers catalog/auth behavior, `store-isolation.test.js` covers tenant boundaries, `knowledge.test.js` and `retrieval.test.js` cover evidence search, `agent.test.js` covers agent orchestration, and `voice.test.js` covers transcription/language behavior. Use these tests when changing corresponding workflows, then run frontend lint/build for UI/API contract changes.

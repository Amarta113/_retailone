# RetailOne

RetailOne helps customers ask about products in one selected supermarket. A seller can create a store, add products, or upload the supplied CSV catalog. Customers can ask in English, Urdu, or Roman Urdu and receive answers based on that store's recorded products.

## What is implemented

- Local email/password accounts with customer and seller roles.
- Store creation and seller-only product management.
- Product create, edit, delete, availability setting, and CSV bulk import.
- Seller-managed public .txt and .md store policies with source cards in agent answers.
- Store-specific retrieval with keyword matching and optional MongoDB Vector Search.
- OpenRouter DeepSeek chat responses streamed into the browser.
- Turn-based voice questions with English, Urdu, and Roman Urdu choices, editable transcripts, and browser spoken answers.
- Basic demand counts from products mentioned in recent questions.

This is a product assistant, not a checkout or payment system. Stock numbers are the last values saved by the store manager.

## Requirements

- Node.js 22 or newer.
- A reachable MongoDB Atlas database.
- An OpenRouter API key with access to the configured chat and transcription models. Set a spending limit for the key in the OpenRouter dashboard before live use.
- Chrome or another browser with microphone recording support for voice input.

The root .env file needs only the existing keys:

- OPENROUTER_API_KEY
- MONGODB_URI
- MONGODB_USERNAME
- MONGODB_PASSWORD

Do not commit .env. The server reads it from the project root. If MONGODB_URI already includes credentials, the separate username and password are not inserted again. No Clerk or other API key is required.

## Start locally

Start the API first and keep it running in one terminal:

    cd server
    npm install
    npm run dev

Keep the website running in a second terminal:

    cd app
    npm install
    npm run dev

Open http://localhost:3000. Next.js proxies /api/v1 requests to the Express API on 127.0.0.1:8000. Both processes must run on the same machine with this configuration. Port 8000 is the API; port 3000 is the website.

On first product indexing, the server downloads the local embedding model into server/.cache. Leave the API running while the catalog is indexed. This cache needs disk space and network access only for the first download.

To inspect both services, MongoDB product counts, embedding states, and the vector index without printing credentials:

    cd server
    node scripts/check-services.js

Add --live to also make small paid OpenRouter chat and transcription checks. The diagnostic reports product_vector as missing, building, ready, or unavailable even when no products are pending. It does not import or modify product data.
The live output shows each chat request's HTTP status, routed provider, finish reason, empty-content result, safe error details, and elapsed time. The tool-call response may have empty text because its result is in `tool_calls`.

## Troubleshooting

Port 8000 serves the API. Open http://localhost:3000 for the website. Visiting http://127.0.0.1:8000 now shows the API address and health path.

If the server reports a MongoDB connection error, open http://127.0.0.1:8000/api/v1/health. A 503 response means accounts, stores, and catalog data are unavailable. Check that the Atlas cluster is running, that the computer's current public IP is allowed in Atlas Network Access, and that the connection URI and network can complete a TLS connection. Do not turn off TLS certificate checks to work around a connection failure.

If OpenRouter rejects a request, the chat or voice UI shows a safe reason such as missing credits, blocked model access, or rate limiting. Check the key, model access, credits, and spending limit in the OpenRouter dashboard. Product lookup can still show recorded matches when the AI response is unavailable.

If voice recording fails, check browser microphone permission and use the text box while resolving it. Urdu text answers work even when the browser has no Urdu speech voice. If Roman Urdu transcription arrives in Urdu script, correct it to Latin letters before sending. A missing or draft policy cannot be cited; publish it from the seller dashboard before testing policy answers.

## First use

1. Open **Get started** and create a **seller** account.
2. Create a store in the manager dashboard.
3. Add products manually, or upload superstore_products.csv from the store dashboard.
4. Create a **customer** account and open the store from **Stores**.
5. Type a question, or choose a voice language and press **Record**. Press **Stop** when finished; recording also stops after 30 seconds. Review and correct the transcript, then press **Send corrected transcript**.

The supplied CSV has 106 products. A CSV import updates products with matching product_id values within that store. Product IDs are scoped to one store.

## Local demo login

A development-only customer account can be kept in server/.demo-account.json. This file is ignored by Git and contains a salted password hash. The demo account created for this workspace uses aa@gmail.com and the password supplied in the conversation.

Start the API with npm run dev, then sign in through the website. The demo account sees a read-only store built from superstore_products.csv, even if MongoDB is temporarily unavailable. It cannot create or edit stores. The demo session is held in memory, so sign in again after the API restarts. The account is disabled when the API is started with npm start.

## Search and AI

The server first retrieves candidate products from the selected store. It uses keyword matching and, when available, multilingual product embeddings with MongoDB Vector Search. A small multilingual model runs locally and caches its files in server/.cache on first use. The model download needs network access but no API key. If the model or Vector Search index is unavailable, keyword search still works. Failed product embeddings retry with increasing delays, up to three attempts per product. Updating or re-importing a product resets its retry count. A newly created Vector Search index can remain in the building state before it becomes ready for queries.

For a MongoDB store, the DeepSeek agent calls read-only product, availability, and published-policy search tools. Typed questions and corrected voice transcripts use the same chat route, agent, and source cards. The CSV-only demo account keeps its existing product-only chat path. The configured chat model is deepseek/deepseek-v4-flash-0731; speech transcription uses openai/whisper-large-v3-turbo. The server uses built-in fetch; no provider SDK is required.

The voice selector sends `language=en` to OpenRouter for English and `language=ur` for Urdu and Roman Urdu. It never auto-detects. Roman Urdu has no separate speech language code, so its transcript may arrive in Urdu script; edit it into Latin letters before sending. The selected answer-script preference accompanies the corrected question. Recording, transcription, searching, speaking, stopped, and failed states are shown in the browser. Cancel discards the current recording or request; failed transcription can be retried without recording again.

Spoken output uses the browser's speech engine. If an Urdu voice is unavailable, the app shows the answer and source cards without blocking text chat. The server does not save raw audio or transcripts. When OpenRouter reports transcription cost, the server saves only model, language, duration, cost, user ID, and timestamp in `voiceUsage`.

## Data and security

- Passwords are stored as salted scrypt hashes.
- Sign-in uses a random, HTTP-only session cookie. Sessions expire after seven days.
- Sellers can change only stores they own.
- Customer questions are not stored in the demand log. It stores only matched product IDs and timestamps.
- Raw microphone audio is sent for transcription and is not stored by this app.
- The API binds to 127.0.0.1. The Next.js app is the browser-facing entry point.

The current local account flow does not include email verification or password reset. Add those before a public production launch.

## Deployment decision and release checks

Use one HTTPS origin and run both processes on the same host. Route public HTTPS traffic to Next.js on port 3000; its existing `/api/v1` rewrite forwards requests to Express on `127.0.0.1:8000`. Keep port 8000 private. Deploying the processes on separate hosts requires a reviewed change to `app/next.config.ts` before release. Keep the OpenRouter key only on the server.

Before public deployment, set an OpenRouter key spending limit, rotate any credentials that were committed in earlier Git history, and confirm the current tree contains no secret file. Review Atlas network access and enable account recovery and email verification. Publish only store policies the seller has approved. Make sure the embedding cache has persistent storage or can be downloaded again on restart.

## Step 6 validation snapshot (2026-10-23)

- All 36 server tests, frontend lint, and frontend build passed. The catalog had 106 ready product embeddings and a ready `product_vector` index.
- A temporary public return policy answered with a source card, changed from 7 to 14 days after replacement, then returned “I don't know” with no source after deletion. The test left 0 policies and 0 chunks in the catalog store.
- Seven live catalog-agent cases took 4.2–11.3 seconds (median 6.0 seconds). Four policy-agent cases took 2.4–6.1 seconds (median 2.9 seconds). Two generated English speech transcriptions took about 1.6 seconds each. These are local observations, not a performance guarantee.
- The live chat requests routed through Cohere, DigitalOcean, and Sail Research. Tool calls succeeded on all three. Answer quality varied: an English no-match question sometimes received Urdu-script text across provider routes, and a similar-products answer showed three names with only one product source card. Fix these before treating language choice and multi-product citations as release-ready.
- Real Urdu and Roman Urdu recordings were not available on this machine. The explicit `en`/`ur` requests and text answer scripts passed automated and live text checks; test real shopper recordings in the target browsers before release. A read-only current-key check found no per-key OpenRouter spending limit or effective budget; set a cap in the dashboard before live use.
- Live role checks rejected customer and cross-owner writes with 403. Ten invalid voice requests returned 400; the eleventh returned 429. Temporary test accounts, sessions, and the test policy were removed.

Provider routes recorded during the live checks (`search` → `availability` → `answer`; a policy check has only `search` → `answer`):

| Safe case | OpenRouter providers | Outcome |
| --- | --- | --- |
| English milk | Cohere → Cohere → Cohere | Correct SKU and price |
| Urdu milk | DigitalOcean → DigitalOcean → DigitalOcean | Correct SKU and Urdu script |
| Roman Urdu milk | Sail Research → DigitalOcean → DigitalOcean | Correct SKU and Latin script |
| Zero stock | Cohere → Cohere → Cohere | Correctly unavailable |
| Similar milk products | Sail Research → Sail Research → Sail Research | Three names, one source card |
| No exact match | Sail Research → Sail Research → Sail Research | No exact product claimed; alternative sourced |
| Missing delivery policy | DigitalOcean search only | “I don't know”; no source |
| Test return policy, version 1 | DigitalOcean → DigitalOcean | Seven days, versioned source |
| Frozen return policy | Cohere → Cohere | Frozen item excluded, versioned source |
| Test return policy, version 2 | DigitalOcean → DigitalOcean | Fourteen days, versioned source |
| After test policy deletion | DigitalOcean search only | “I don't know”; no source |
| Generated English speech about tomatoes | STT provider not exposed; Cohere → Cohere → Cohere for chat | Correct transcript and SKU |
| Corrected spoken product name | Cohere → Cohere → Cohere | Correct out-of-stock SKU |

For an English no-match question in the empty second store, DigitalOcean produced Urdu-script text in repeated automatic routes. In a controlled comparison, DigitalOcean and Cohere answered in English while Sail Research answered in Urdu. All three still called the product search tool and returned no cross-store source. The language issue was not consistently tied to one provider.

## Project layout

- app/: Next.js pages and client UI.
- server/: Express API, MongoDB access, local authentication, product retrieval, and OpenRouter integration.
- superstore_products.csv: example catalog for import.
- Functional.md: a historical assessment of the original starter code before this implementation.

## Implementation details

- [SYSTEM_DESIGN.md](./SYSTEM_DESIGN.md): end-to-end architecture, MongoDB model/indexes, and seller/shopper workflows.
- [AUTH.md](./AUTH.md): account creation, sessions, demo access, and authorization boundaries.
- [CHAT.md](./CHAT.md): detailed typed chat, retrieval, streaming, voice, source, and data-handling behavior.
- [PIPELINE.md](./PIPELINE.md): product indexing, policy retrieval, chat, and voice request flows.

## Checks

Run `npm test` in `server/`, then `npm run build` and `npm run lint` in `app/`. Run `node scripts/check-services.js --live` from `server/` for small paid OpenRouter checks and the current MongoDB/vector-index status. The safe demand log stores product IDs and timestamps, not full questions; voice usage stores cost and duration, not raw audio. Live MongoDB and OpenRouter checks require working access.

See [TESTING.md](./TESTING.md) for automated test coverage, complete manual feature-testing scenarios, live-service testing notes, and a test-results template.

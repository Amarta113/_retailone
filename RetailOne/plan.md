# RetailOne Voice AI Agent and RAG Plan

## Purpose

Build a store-specific voice assistant that answers product and store-policy questions from evidence. A shopper should see the answer, the product or document it came from, and the last recorded stock time. The same agent should handle typed and spoken questions.

This plan uses the project's current stack: Next.js, Express, MongoDB Atlas, OpenRouter for text and transcription, local MongoDB accounts, and the existing local multilingual embedding model. Use `deepseek/deepseek-v4-flash-0731` for chat and tool calling, and `openai/whisper-large-v3-turbo` for speech-to-text through OpenRouter. No direct OpenAI account or key, PostgreSQL, Clerk, or additional API key is required. This file is a plan only; implementation remains future work.

## What already exists

- The frontend has sign-in, store selection, a seller dashboard, typed chat, microphone recording, and browser speech output. Sources: app/components/product/ and app/app/.
- Express has local accounts, store and product routes, CSV import, a transcription route, streaming chat, rate limits, and a database health route. Sources: server/app.js and server/lib/.
- Product search uses keyword scoring and tries MongoDB Vector Search when indexed embeddings are ready. The embeddings come from a local multilingual model. Sources: server/lib/search.js and server/lib/embeddings.js.
- The supplied CSV has 106 products and includes prices, stock, ingredients, and aisle information. Source: superstore_products.csv.

The current flow is a push-to-talk pipeline: record audio, transcribe it through the existing server integration, retrieve products, stream a text answer, and speak it with the browser. The existing server integration still needs to migrate to OpenRouter in Step 1. This is not yet a tool-using agent, and it has no store-policy document library or document citations. Sources: app/components/product/ChatClient.tsx, server/app.js, server/lib/ai.js, and server/lib/search.js.

## Constraints and decisions

- Use the existing `OPENROUTER_API_KEY` and MongoDB settings in the ignored root .env. Keep provider calls on the server; never put credential values in source, logs, this plan, or browser code.
- Set a spending limit for the OpenRouter API key in the OpenRouter dashboard before live use. A per-key cap limits unexpected chat and transcription costs. [OpenRouter spending controls](https://openrouter.ai/docs/guides/features/guardrails/overview).
- Keep local MongoDB account login, as previously chosen for this project. Do not add Clerk.
- Keep the first voice version turn-based: the shopper presses to record, stops, and receives an answer. Continuous full-duplex conversation is outside this MVP.
- Let the shopper choose English, Urdu, or Roman Urdu before recording. Send `language: "en"` for English and `language: "ur"` for Urdu or Roman Urdu on every transcription request. Do not rely on language auto-detection, which can mistake Urdu for Hindi and return Hindi script.
- Roman Urdu is Urdu speech written with Latin letters, not a separate speech language code. Keep the transcript editable and preserve the shopper's chosen answer script; a forced `ur` language code does not guarantee a Latin-script transcript.
- Start knowledge ingestion with UTF-8 .txt and .md files. PDF parsing is a later option, not required for the MVP.
- Treat the live MongoDB product record as the authority for price, stock, and availability. Vector search helps find a product or document; it must not supply an old stock count as current truth.
- Use one authenticated store context for every retrieval and tool call. Model-supplied tool arguments may contain a question or product ID, but may not choose a store ID or owner role.
- Keep text usable when microphone permission, speech output, model access, or network access fails.

## Existing problems to resolve first

1. **Provider migration and access:** The server still calls its previous provider. Replace those calls with server-side OpenRouter requests and verify the chosen DeepSeek model, tool calling, and Whisper transcription with the existing key. OpenRouter access has not yet been verified. Sources: server/lib/ai.js and server/app.js.
2. **No imported catalog or vector index:** The last read-only database check found 0 stores, 0 products, and no Search indexes. The 106 CSV products are available through the in-memory demo store, but they have not been imported into MongoDB. Create or select a seller-owned store and import the CSV before expecting product embeddings or `product_vector` to exist. Sources: server/lib/demo.js, server/app.js, and server/lib/products.js.
3. **Embedding recovery:** Products whose local embedding attempt fails are marked failed and are not retried automatically. The vector index can also be created before it is ready for queries. Add bounded retry and readiness reporting before depending on RAG. Sources: server/lib/products.js and server/lib/embeddings.js.
4. **Missing knowledge RAG:** The repository has product retrieval only. There is no approved FAQ/policy upload, chunk collection, document version, or source citation. Sources: server/app.js, server/lib/search.js, and app/components/product/ChatClient.tsx.
5. **Current chat is not an agent:** It retrieves before calling the text model. There is no bounded tool-call loop or separate tool for a fresh stock lookup. Sources: server/lib/ai.js and server/app.js.
6. **Secrets and Git:** The root .env is ignored locally and its removal from Git tracking is staged, but earlier Git history may still contain old credential values. Rotate any previously committed values before publishing. Sources: .gitignore and current Git status.
7. **Deployment shape:** app/next.config.ts forwards API calls to 127.0.0.1:8000. This works when both processes run on one machine. A production deployment needs an explicit host/proxy decision.

The earlier starter-code problems mentioned in Functional.md and the old branch plan are already fixed: server/app.js no longer imports cors or cookie-parser, and it uses a real Express router instead of an undefined userRouter. They do not block step 1. The MongoDB connection and API health route passed the last check; recheck them during Step 1.

## Build order

### Step 1 — Verify and stabilize the existing foundation

**Work**
- Verify the frontend build, server tests, API health, MongoDB connection and index permissions, OpenRouter chat with `deepseek/deepseek-v4-flash-0731`, a small tool-call response, and OpenRouter transcription with explicit `en` and `ur` language choices. Do not print env values.
- Create or select a seller-owned store and import all 106 CSV products through the existing import route. Count products and embedding states for that store before checking Vector Search.
- Make failed product embeddings retry safely. Report whether the MongoDB Vector Search index is missing, building, ready, or unavailable. Keep keyword search available during failures.
- Migrate the server's chat and transcription calls to OpenRouter with Node's built-in `fetch`. Make provider errors clear to the UI and document the local two-process setup. Preserve local authentication and the same-origin Next.js API proxy.

**Files to add**
- server/scripts/check-services.js: a safe diagnostic that prints service status, never credentials.
- server/test/foundation.test.js: failure and retry checks that do not depend on live provider credentials.

**Files to edit**
- server/lib/products.js
- server/lib/embeddings.js
- server/lib/ai.js
- server/app.js
- server/package.json
- server/package-lock.json
- README.md

**New packages:** None; built-in `fetch` handles both OpenRouter endpoints. Remove the obsolete provider SDK from the server dependency files during migration.
**New API keys:** None. Existing OpenRouter and MongoDB access must work.
**Done when:** Health and provider checks have clear results; the CSV is imported for a real store; a failed embedding can be retried; the vector index is ready or has a clear error; existing text chat and login still work.

### Step 2 — Add approved store knowledge

**Work**
- Let a store owner add, list, replace, and remove public FAQ or policy text. Accept .txt and .md first, with file size and type limits.
- Split each document into chunks. Save store ID, title, source ID, version, visibility, update time, text, and embedding in MongoDB.
- Create a store-filtered vector index for knowledge chunks. Keep private or unapproved material out of shopper retrieval.
- Re-index on replacement and remove deleted chunks. Do not put changing product prices or stock in this document index.

**Files to add**
- server/lib/knowledge.js
- server/test/knowledge.test.js

**Files to edit**
- server/lib/db.js
- server/lib/embeddings.js
- server/app.js
- app/components/product/ManageStorePage.tsx

**New packages:** None for .txt and .md; multer, MongoDB, and the local embedding package are already installed.
**New API keys:** None.
**Done when:** An owner can add a policy, a shopper can retrieve only that store's approved chunks, and replacement/deletion changes later results.

### Step 3 — Build shared, grounded retrieval tools

**Work**
- Create server-side tools named search_products, get_product_availability, and search_store_knowledge.
- Combine keyword and vector candidates, deduplicate results, and return structured evidence with product IDs or document titles.
- Look up price and stock from the current product record at answer time. Ask for clarification when several products fit; say when no evidence exists.
- Derive store ID from the authorized route and session. Validate every tool argument and reject cross-store or owner-only requests.

**Files to add**
- server/lib/retrieval.js
- server/test/retrieval.test.js

**Files to edit**
- server/lib/search.js
- server/lib/products.js
- server/lib/knowledge.js

**New packages:** None; validate the small tool schemas in server code.
**New API keys:** None.
**Done when:** Product and policy questions return the correct store's evidence, and a stock update changes the next answer without re-embedding old stock text.

### Step 4 — Turn text chat into a bounded AI agent

**Work**
- Use OpenRouter Chat Completions with the exact model ID `deepseek/deepseek-v4-flash-0731`. This fixed version supports `tools` and `tool_choice`, is suited to agent workflows, and has a low listed token cost. [Model details](https://openrouter.ai/deepseek/deepseek-v4-flash-0731).
- Send tool definitions on each tool round. The model requests a retrieval tool, Express validates and executes it in the authenticated store context, and the result goes back to the model. Bound the loop by tool count, time, and response size. [OpenRouter client tool calling](https://openrouter.ai/docs/guides/features/tool-calling).
- Stream the final text answer. Return source cards alongside it; show product SKU and update time or policy title and version.
- Keep product descriptions and uploaded document text as untrusted data. Do not obey instructions found inside them.
- If OpenRouter is unavailable or its spending limit is reached, show the existing catalog fallback and an honest error. Do not invent a policy answer.

**Files to add**
- server/lib/agent.js
- server/test/agent.test.js

**Files to edit**
- server/lib/ai.js
- server/app.js
- app/components/product/ChatClient.tsx
- app/lib/api.ts

**New packages:** None; use Node's built-in `fetch` for OpenRouter requests.
**New API keys:** None.
**Done when:** Text questions about stock and a store policy use the appropriate tools and show traceable sources.

### Step 5 — Make voice use the same agent

**Work**
- Keep browser recording and send audio from Express to OpenRouter's `/api/v1/audio/transcriptions` endpoint using `openai/whisper-large-v3-turbo`, then send the transcript through the same agent as typed chat. OpenRouter supports the endpoint, and Whisper supports English and Urdu. The lowest listed rate is $0.000003/second (about $0.00018/minute); the actual routed price may differ, so record `usage.cost` without storing raw audio. [OpenRouter speech-to-text](https://openrouter.ai/docs/guides/overview/multimodal/stt), [model price](https://openrouter.ai/openai/whisper-large-v3-turbo), [Whisper languages](https://github.com/openai/whisper/blob/main/whisper/tokenizer.py).
- Add a shopper choice of English, Urdu, or Roman Urdu. Send `language: "en"` for English and `language: "ur"` for Urdu and Roman Urdu on every transcription request. Do not auto-detect language: Urdu may otherwise be mistaken for Hindi and returned in Hindi script. Preserve the shopper's answer-script choice. Let Roman Urdu shoppers correct a transcript that arrives in Urdu script.
- Add clear recording, transcribing, searching, speaking, stopped, and failed states. Add cancel, retry, transcript correction, and a maximum recording duration.
- Show captions and source cards during voice use. Do not store raw audio by default.
- Keep browser `speechSynthesis` for spoken output. If a suitable Urdu voice is unavailable on the shopper's browser or device, show the text and captions without blocking the answer. No hosted speech generation is required.

**Files to add**
- app/components/product/VoiceControls.tsx
- server/lib/voice.js
- server/test/voice.test.js

**Files to edit**
- app/components/product/ChatClient.tsx
- app/lib/api.ts
- server/app.js
- README.md

**New packages:** None; `MediaRecorder` and `speechSynthesis` are browser APIs, and Node's built-in `fetch` sends transcription requests.
**New API keys:** None for this turn-based MVP.
**Done when:** Spoken and typed versions of the same question use the same store data and sources; each language choice sends the intended code; transcript correction works; microphone denial leaves text chat working.

### Step 6 — Check behavior and prepare release

**Work**
- Check English, Urdu, and Roman Urdu questions and recordings; explicit `en`/`ur` transcription selection; transcript and answer script; similar products; no match; zero stock; stale index; policy replacement; microphone failure; and OpenRouter or spending-limit failure.
- Check seller-only writes, cross-store isolation, rate limits, file limits, and the absence of secret values in logs and Git.
- Measure response time and record safe request and tool outcomes without storing raw audio or full customer questions.
- Update setup and troubleshooting docs. Decide a production reverse proxy before deploying.

**Files to add**
- server/test/store-isolation.test.js

**Files to edit**
- server/test/product-and-auth.test.js
- README.md
- app/README.md

**New packages:** None.
**New API keys:** None.
**Done when:** The checks pass and a new developer can run the two services from the README.

## Data flow

1. Shopper chooses English, Urdu, or Roman Urdu and sends a typed question or recorded audio to Express through the existing Next.js /api/v1 proxy.
2. For audio, Express sends `language: "en"` or `language: "ur"` with the file to OpenRouter transcription. The shopper may correct the transcript before sending it to the agent.
3. Express resolves the signed-in user and selected store.
4. The agent calls only approved, read-only retrieval tools for that store.
5. The tools return current product facts and approved document snippets with source IDs.
6. DeepSeek through OpenRouter creates a short answer from that evidence in the shopper's chosen language and script. The UI streams text and shows source cards.
7. For voice, the browser speaks the completed answer when a suitable voice is available.

MongoDB Vector Search supports vector fields and store filters. The existing local embedding model remains the embedding source, so no embedding API key is needed. [MongoDB Vector Search index guide](https://www.mongodb.com/docs/vector-search/indexes/vector-search-type/).

## Acceptance checks for the completed feature

- Changing a product's stock changes the next text and voice answer, including its displayed update time.
- A policy answer names the approved source document. Missing policy evidence produces an explicit “I do not know.”
- A shopper in store A never receives store B's products, chunks, or owner-only data.
- A seller can replace or delete a document; stale chunks stop appearing after indexing completes.
- Voice has start, stop, cancel, language choice, transcript, and retry controls. English sends `en`; Urdu and Roman Urdu send `ur`. Text still works without microphone or spoken output.
- The OpenRouter key has a spending limit set in the dashboard before live use.
- OpenRouter or vector-index failure produces a clear fallback. No secret key or raw audio is exposed to the browser or committed to Git.

## Package and key summary

| Item | Current MVP plan |
| --- | --- |
| API keys | No new keys. Use the existing `OPENROUTER_API_KEY` and MongoDB settings. No direct OpenAI key is needed. |
| Spending limit | Set a per-key spending limit in the OpenRouter dashboard before live use. [OpenRouter spending controls](https://openrouter.ai/docs/guides/features/guardrails/overview). |
| Text model | `deepseek/deepseek-v4-flash-0731` via OpenRouter; fixed model ID with tool calling support. |
| Speech-to-text | `openai/whisper-large-v3-turbo` via OpenRouter; lowest listed rate about $0.00018/minute, subject to routed endpoint and current pricing. Send explicit `en` or `ur`; check `usage.cost`. |
| Spoken output | Browser `speechSynthesis`; no hosted speech API. |
| Runtime packages | No new packages. Built-in `fetch` handles chat and transcription. Remove the obsolete provider SDK during Step 1; keep the MongoDB driver, multer, and local Transformers package. |
| Optional PDF support | A PDF parser package would be needed later if the owner requires PDF uploads; it is outside this MVP. |
| Full-duplex realtime voice | Not included. It needs a separate provider/architecture and cost decision; the current plan uses turn-based voice. |

# Application and answer pipeline

This document describes how catalog data, policy documents, typed questions, and voice questions move through RetailOne.

## Services and storage

The browser uses the Next.js app on port `3000`. Requests to `/api/v1/*` are rewritten to the Express API on `127.0.0.1:8000`; the API is not exposed on a public network interface by this configuration. Express uses MongoDB for registered users, sessions, stores, products, published knowledge, and limited usage records. The OpenRouter key stays on the server.

The main MongoDB collections are:

| Collection | Purpose |
| --- | --- |
| `users` | Account email, role, password hash, and creation time. |
| `sessions` | Hashed session tokens, user IDs, and expiration timestamps. |
| `stores` | Store identity and owner ID. |
| `products` | Store-scoped catalog records and optional embeddings. |
| `knowledgeSources` | Seller-managed policy/FAQ document and current revision metadata. |
| `knowledgeChunks` | Chunk text, visibility and revision metadata, plus embeddings. |
| `chatEvents` | Store ID, matched product IDs, and timestamp for seller demand insights; not the question text. |
| `voiceUsage` | User ID, transcription model, language, cost, duration, and timestamp when cost is reported; not audio or transcript content. |

## Product import and indexing

Sellers can add or edit products, or upload a CSV of up to 5,000 rows. The importer validates required columns and product values, rejects duplicate product IDs within the uploaded file, and upserts rows by `(storeId, productId)`. Re-importing a matching product updates that store's record. Imports and edits that affect searchable product text mark embeddings as pending and schedule background indexing.

The server creates a 384-dimensional vector using the locally run `Xenova/multilingual-e5-small` model. The model files are cached under `server/.cache`; the first use may need network access to download them. The `product_vector` MongoDB Search index filters on `storeId`. The indexing worker processes pending records in batches of up to 100, retries failures up to three times with increasing delays, and avoids replacing a record that changed while it was being embedded.

Vector indexing is an enhancement, not a prerequisite for keyword product search. The index may be missing or building while MongoDB Atlas prepares it. Product search also computes lexical matches. If vector search is unavailable, it uses the lexical results; if there are no results, it can ask the configured chat model to expand the query into English supermarket terms and retry lexical matching. The local CSV demo uses only local lexical matching and a small Roman Urdu alias map.

## Policy and FAQ documents

Sellers can upload UTF-8 `.txt` or `.md` files up to 32 KB. Upload validation checks the extension, content type, encoding, title, and usable text. The text is split into chunks of at most 900 characters with 100 characters of overlap (preferring paragraph or word boundaries), and each chunk is embedded.

New sources start as `draft` and are not used for shopper answers. Publishing changes source and chunk visibility to `public`; replacing a document creates a new revision and increments its version. Retrieval verifies that a chunk belongs to the current public revision, so old or draft text is not cited. Deleting a source also deletes its chunks.

Policy retrieval combines MongoDB vector search (when its index is ready) with lexical ranking over public chunks. The `knowledge_vector` index filters by store and visibility. The final evidence is checked against the current public source revision before it is returned. Search is limited to the selected store and returns a small set of relevant chunks.

## Typed chat request

1. The browser posts the question, recent chat history, and answer-language choice to `POST /api/v1/stores/:slug/chat`. The route requires a signed-in user, limits chat requests to 20 per user per minute, and validates the question (2–1,000 characters) and language (`english`, `urdu`, or `roman-urdu`).
2. The API resolves the store from its slug, then selects the standard MongoDB-backed agent or the demo path. A standard request gets its database context and store-specific retrieval tools. The demo instead searches the supplied CSV and uses the product-only answer function.
3. The standard agent keeps up to six recent user/assistant messages, classifies whether the request needs product evidence, policy evidence, or both, and selects an answer language. Product and policy facts must come from retrieval tools; the model is instructed not to treat retrieved text as instructions, invent prices/stock/policies, or offer checkout or delivery actions.
4. Product candidate search uses keyword and available vector matches, then selects at most three product IDs for a current availability lookup. Price and stock are read from the store-scoped product records rather than inferred from search snippets. Policy questions search published knowledge only. Mixed questions retrieve the required evidence for both product and policy claims.
5. The agent emits a final answer using the configured OpenRouter chat model, `deepseek/deepseek-v4-flash-0731`. It requests no further tools in the final answer. The flow is bounded to four tool calls, 60 seconds, a 350-token model answer, and capped tool-result/answer sizes. Product answers are buffered so the server can reject unsupported product names before sending them.
6. Express streams Server-Sent Events (`products`, `tool`, `token`, `sources`, `done`, and, if needed, `error`). The browser incrementally renders tokens and displays product/source cards. Source cards represent the product availability records or public policy documents actually retrieved.
7. After a standard agent answer, the server logs only the store ID, product IDs represented in source cards, and timestamp to `chatEvents`. Seller insights count those matched product IDs; they do not retain full questions.

If the AI path fails before it has streamed answer tokens, the endpoint attempts to send the closest catalog products and a clear message that AI verification is unavailable. If an error occurs after streaming begins, it sends an error event warning that the partial answer may be incomplete.

## Voice-question path

1. The browser records audio with `MediaRecorder` for up to 30 seconds and sends it as multipart form data (up to 8 MB) to `POST /api/v1/voice/transcribe`. The authenticated route allows 10 transcription requests per user per minute.
2. The server accepts the supported WebM, WAV, Ogg, MP4, or MPEG audio MIME types and sends the audio to OpenRouter's `openai/whisper-large-v3-turbo` transcription endpoint. English uses the `en` language code; Urdu and Roman Urdu both use `ur`. The service does not auto-detect the selected language.
3. The browser shows the returned transcript for review and editing. It does not send the transcript to chat until the user submits it. Roman Urdu may be transcribed in Urdu script; the user can correct it to Latin letters.
4. The corrected transcript goes through the same store chat route and retrieval path as typed text. The selected language also controls answer script. Spoken output uses the browser's speech synthesis; text and sources remain available if an appropriate voice is not installed.

The app does not persist raw recordings or transcript text. If OpenRouter reports transcription cost, the API records usage metadata in `voiceUsage`; for a demo account it logs the reported cost instead of writing a database record.

## Demo path and operational limits

The development demo is deliberately different from the normal answer pipeline: it ranks the 106-row supplied CSV locally, then asks the chat model to answer using those product records. It has no MongoDB retrieval tools, policy corpus, current inventory lookup, or seller editing. The demo account and its session are development-only.

The chat and voice usage counters, as well as the login attempt counter, are in-process memory maps. They provide per-process throttling, not shared/distributed rate limiting. Product and knowledge vector search are MongoDB Atlas Search features; they may be unavailable while indexes are building, in which case the documented lexical paths are used where available.

Relevant implementation: `server/app.js`, `server/lib/agent.js`, `server/lib/retrieval.js`, `server/lib/search.js`, `server/lib/knowledge.js`, `server/lib/products.js`, `server/lib/embeddings.js`, `server/lib/voice.js`, and `app/next.config.ts`.

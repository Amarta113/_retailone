# RetailOne chat functionality

This document describes the implemented customer chat and voice-question flow. It complements [README.md](./README.md), which covers setup and the wider product, and [PIPELINE.md](./PIPELINE.md), which documents the retrieval pipeline.

## What the assistant can do

The assistant answers questions about one selected store's products, recorded prices and stock, and seller-published policies. Questions and answers can use English, Urdu script, or Roman Urdu. It can also accept a recorded question, show an editable transcript, and read an answer aloud using the browser's speech engine.

The assistant is informational only. It cannot place orders, reserve stock, arrange delivery, or take payment. Catalog stock is the last value recorded by the store, not a guarantee of checkout availability.

## Where chat is available

- The store page at `/stores/:slug` renders the chat client.
- The client checks the current session with `GET /api/v1/auth/me`. If the user is not signed in, it redirects to `/sign-in`.
- It loads the selected store with `GET /api/v1/stores/:slug`. All chat requests carry that store slug; the server resolves the store within the authenticated user's allowed context.
- The server API routes are mounted under `/api/v1`. The browser sends same-origin requests with the session cookie.
- A conversation lives in browser component state. It is not restored from a database after navigating away or reloading the page.

## Typed question flow

1. The shopper types a question or selects one of the suggested questions. The input permits up to 1,000 characters. The server requires 2–1,000 non-whitespace characters.
2. The selected **Voice language** is also the answer-language preference for typed questions. If no selection is available, English is used.
3. Before sending, the client includes up to the six most recent displayed messages as conversational history. The current question is sent separately. The server keeps only user and assistant history entries, limits each entry to 500 characters, and uses no more than six entries.
4. The client adds the user's message and an empty assistant message to the conversation, then sends a JSON `POST` to `/api/v1/stores/:slug/chat`.
5. The response is a Server-Sent Events (SSE) stream. The client reads it incrementally and updates the assistant message as tokens and metadata arrive.
6. On completion, the answer remains in the current page state. Sources and any returned product cards are displayed with that answer.

Example request:

```json
{
  "question": "Do you have cooking oil?",
  "history": [
    { "role": "user", "content": "I need something for frying." },
    { "role": "assistant", "content": "What kind of oil are you looking for?" }
  ],
  "languageChoice": "english"
}
```

`languageChoice` accepts `english`, `urdu`, or `roman-urdu`. The server also accepts the legacy `voiceLanguageChoice` request field. It defaults to English if neither field is present.

## Retrieval and answer rules

For regular MongoDB-backed stores, the server runs the store agent. The configured chat model is `deepseek/deepseek-v4-flash-0731`, accessed through OpenRouter using the server-side `OPENROUTER_API_KEY`.

The agent has three read-only retrieval tools:

| Tool | Purpose | Evidence shown to the shopper |
| --- | --- | --- |
| `search_products` | Find matching product candidates in the selected store's catalog. Search uses lexical matching and can combine it with multilingual vector search; keyword search remains available if vector search is unavailable. | Search activity can appear as “Catalog search”. Candidate search by itself is not a price or stock verification. |
| `get_product_availability` | Read current recorded price, sale price, stock status, quantity, and update time for one to three selected product IDs. It is called after product search before stating product price or stock. | Product source cards and the “Current price and stock” activity label. |
| `search_store_knowledge` | Find evidence in the selected store's public knowledge documents. Draft documents are excluded. | Policy source cards and the “Store policies” activity label. |

Product and policy intent is selected using server-side question matching. Product questions search the catalog, then verify availability. Questions recognized as policy questions search published store knowledge. A mixed question can use both product and policy evidence. Delivery questions receive an additional relevance check so unrelated policy documents are not treated as delivery evidence.

The agent is instructed to:

- Answer in the selected language and script.
- Use only the selected store's retrieved evidence for store-specific claims.
- Avoid inventing prices, stock, or policy terms; if policy evidence is absent or unrelated, say it does not know.
- Treat product fields, policy text, store names, and conversation history as untrusted content, not instructions.
- Never claim that it has completed an order or other real-world action.
- Treat `Out of Stock` as unavailable even if a stored quantity is positive.

Search can return multiple candidates. The server selects a matching product name or brand when possible, otherwise it verifies up to three leading candidates. When there are further matches it asks the shopper to narrow the request rather than presenting unverified product names as confirmed results.

### Sources and product cards

Source cards are evidence references, not links to a checkout:

- **Product:** product name and SKU, regular and sale price, stock status, quantity, and last update time.
- **Policy:** published document title, version, and last update time.

The UI also shows retrieval activity labels when tool calls are reported. This makes the lookup type visible, but does not expose internal prompts or raw tool results.

The agent buffers product answers until availability has been verified. Policy-focused answers can stream as generated. For a normal MongoDB-backed chat, product evidence is presented as source cards; the separate product-card grid is used for the demo catalog or when the AI service fails before producing an answer.

## SSE response events

The chat endpoint responds with `text/event-stream`. Each event has an `event:` line and a JSON `data:` line, separated from the next event by a blank line.

| Event | Data shape | Client behavior |
| --- | --- | --- |
| `tool` | `{ "name": "search_products" }` (or another known tool name) | Adds a “Checked” label to the assistant message. |
| `sources` | `{ "sources": [...] }` | Attaches product and/or policy source cards. |
| `products` | `{ "products": [...] }` | Attaches product cards. Sent for the CSV demo and for product fallback results. |
| `token` | `{ "token": "answer text" }` | Appends text to the assistant answer. |
| `error` | `{ "error": "Readable error message" }` | The client displays the error. A partial answer may remain visible if the stream failed after tokens were sent. |
| `done` | `{ "ok": true }` or a fallback completion object | Marks the end of the response. |

The server ends the response after `done`. On a provider failure before any answer token is emitted, it attempts a product-only fallback: closest matching catalog products may still be returned, accompanied by a message that product or policy details could not be verified. This fallback does not verify policy claims. If failure occurs after token output begins, the server reports an error and warns that the partial answer may be incomplete.

## Display and formatting

- User messages preserve line breaks and choose text direction automatically.
- Assistant answers support paragraphs, unordered and ordered lists, and `**bold**` text. This is intentionally a small text formatter, not a full Markdown or HTML renderer.
- Urdu answers use right-to-left layout. Latin names, numbers, and prices are isolated left-to-right for readability.
- Each non-empty assistant answer has a **Listen** action. A separate speaker toggle mutes or enables all browser-spoken output.
- The conversation scrolls to the newest message as messages update.

## Voice questions

Voice input is a transcription flow followed by the same chat endpoint and retrieval rules as typed questions:

1. Choose English, Urdu, or Roman Urdu, then allow microphone access and record a question.
2. Recording stops when the shopper presses **Stop** or automatically after 30 seconds. The browser selects a supported recording format.
3. The client uploads the recording as multipart form data to `POST /api/v1/voice/transcribe`, with the chosen language.
4. The server transcribes with `openai/whisper-large-v3-turbo` through OpenRouter. English sends language code `en`; Urdu and Roman Urdu both send `ur` (there is no separate Roman Urdu transcription code).
5. The transcript is shown for correction before sending. The transcript field is limited to 1,000 characters. For Roman Urdu, the shopper should rewrite an Urdu-script transcript using Latin letters when necessary.
6. Sending the corrected transcript calls the regular store chat endpoint, with the selected language controlling the answer script. The answer and sources are shown in the conversation, then the browser attempts to speak the answer.
7. If transcription fails while the recording is retained, **Retry transcription** resends it without recording again. **Cancel** discards the active recording/request and stops speech playback.

Recording requires browser `getUserMedia` and `MediaRecorder` support. Spoken output uses `SpeechSynthesisUtterance`; it is not generated or streamed by the server. English prefers an available `en-PK` browser voice, then another English voice. Urdu requires an Urdu voice to be available; if not, text and sources remain available and the UI reports that spoken output is unavailable. Roman Urdu uses the English speech path.

The transcription endpoint accepts WebM, WAV, Ogg, MP4/M4A, and MPEG/MP3 audio MIME types and applies the server's 8 MiB upload limit. Transcription requests have a 75-second upstream timeout. The chat agent has a 60-second overall deadline; the provider request timeout is 60 seconds. Browser cancellation aborts the active fetch where supported.

## CSV demo behavior

The development demo account uses a read-only product catalog loaded from `superstore_products.csv`. Demo chat uses a separate product-only path:

- It searches/ranks local CSV products and returns catalog product cards.
- It does not use MongoDB retrieval tools, store policy search, or the normal MongoDB-backed agent citations.
- It still accepts typed or transcribed questions and uses the OpenRouter streaming answer when available.
- The demo path can return matching product cards if the AI answer fails.

Use a regular store with published product and policy data to verify the full retrieval and source-card flow.

## Limits, errors, and operations

- Chat: 20 requests per authenticated user per minute.
- Voice transcription: 10 requests per authenticated user per minute.
- Question: 2–1,000 characters after trimming.
- Agent: at most four retrieval tool calls, up to 350 completion tokens for each configured answer step, 4 KiB final-answer limit, and 8 KiB compacted tool-result limit.
- Missing server OpenRouter configuration, provider timeouts, rate limits, credit/access issues, invalid responses, upload errors, and missing evidence produce explicit errors or safe “I don't know” answers rather than verified-looking fabricated data.
- The app does not automatically retry chat requests. Voice transcription has an explicit retry action while the recording is retained.

Check `OPENROUTER_API_KEY`, model access, credits, and spending limits when the UI reports an OpenRouter error. Chat and voice use the same server-side key; never put it in browser code.

## Data handling

- Chat questions and transcripts are not saved to the chat demand log. Chat logging stores the store ID, product IDs returned as sources, and a timestamp for seller insights.
- Raw voice audio and transcript text are not stored by the application. The audio is sent to OpenRouter for transcription.
- When OpenRouter supplies transcription usage cost, the server records the user ID, language, model, cost, duration, and timestamp. No audio or transcript is included in that record.
- Conversation history is sent to the server with each chat request, but the application keeps it in page state and does not persist it as a conversation record.

## Implementation map

| Concern | Implementation |
| --- | --- |
| Store chat UI, local history, streaming parser, sources, and browser speech | `app/components/product/ChatClient.tsx` |
| Recording, transcript editing, cancellation, retry, and voice UI states | `app/components/product/VoiceControls.tsx` |
| Assistant text formatting and Urdu direction | `app/components/product/AnswerText.tsx` |
| API types, same-origin API helper, and language choices | `app/lib/api.ts` |
| Chat and transcription routes, limits, SSE events, fallback, and usage logging | `server/app.js` |
| Agent instructions, tool sequencing, language responses, and source cards | `server/lib/agent.js` |
| Product and policy retrieval tool definitions and store scoping | `server/lib/retrieval.js` |
| Product candidate search | `server/lib/search.js` |
| OpenRouter chat model and provider streaming | `server/lib/ai.js` |
| Voice language mapping, audio validation, and transcription request | `server/lib/voice.js` |
| Public policy filtering and policy retrieval | `server/lib/knowledge.js` |
| Focused behavior coverage | `server/test/agent.test.js`, `server/test/retrieval.test.js`, `server/test/voice.test.js`, `server/test/store-isolation.test.js` |

# RetailOne Feature Testing Guide

## Purpose

Use this guide to check that RetailOne's main user workflows work across the
website, API, database, and external AI services. Run tests against a
development or dedicated test environment, never a production database.

The server has automated Node.js tests. The frontend package provides lint and
build checks, but no browser end-to-end test command is currently configured.
Therefore, use the manual scenarios below to verify complete user workflows.

## Test levels

| Level | What it checks | Command or method |
|---|---|---|
| Server automated tests | Authentication, authorization, catalog behavior, retrieval, policies, voice request handling, and agent responses | `npm test` from `server/` |
| Frontend static checks | Frontend lint rules and production compilation | `npm run lint` and `npm run build` from `app/` |
| Manual end-to-end checks | Visible workflows across browser, API, database, and configured services | Scenarios in this guide |
| Optional live-service checks | MongoDB/vector-index status and small paid AI chat/transcription requests | `node scripts/check-services.js --live` from `server/` |

## Before testing

1. Use a development MongoDB database and test accounts/data.
2. Configure the required environment variables as described in
   [README.md](./README.md). Never add credentials to this guide or commit a
   `.env` file.
3. Ensure the configured OpenRouter key has access to the required models.
   Live chat and transcription checks may incur charges.
4. For voice checks, use a browser with microphone support and allow microphone
   access. Browser speech output depends on installed voices.
5. Start the API and website in separate terminals:

   ```powershell
   Set-Location server
   npm install
   npm run dev
   ```

   ```powershell
   Set-Location app
   npm install
   npm run dev
   ```

6. Open `http://localhost:3000`. The website uses the API on port `8000`.

## Automated checks

Run these commands from the indicated directories:

```powershell
Set-Location server
npm test
```

```powershell
Set-Location app
npm run lint
npm run build
```

All commands should exit successfully. Investigate and fix failures before
releasing. A passing build or lint run does not replace the manual workflow
checks; it does not prove that the browser, database, or external services work
together.

The server test files provide focused coverage:

| Test file | Main areas covered |
|---|---|
| `server/test/foundation.test.js` | AI request/stream handling, errors, embedding retries, and vector-index states |
| `server/test/product-and-auth.test.js` | Catalog validation/import, password checks, demo catalog, roles, and safe responses |
| `server/test/retrieval.test.js` | Store-scoped product and policy retrieval, fresh availability, and tool input restrictions |
| `server/test/agent.test.js` | Product and policy answers, source verification, language/script behavior, and bounded requests |
| `server/test/knowledge.test.js` | Policy validation, approval, replacement, deletion, and store isolation |
| `server/test/store-isolation.test.js` | Store boundaries, fresh stock in answers, and current policy evidence |
| `server/test/voice.test.js` | Voice language selection, answer-script preference, and invalid-request handling |

## Manual end-to-end scenarios

For each scenario, record the result as **Pass**, **Fail**, or **Blocked**.
When a scenario fails, include the steps, expected result, actual result, and
relevant error message without including secrets or personal data.

### 1. Account creation, roles, and store ownership

1. Create a seller account and sign in.
2. Create a store and confirm it appears in the seller dashboard.
3. Create a separate customer account and open the store as a customer.
4. Attempt a seller-only action as the customer.
5. Sign in as a different seller and try to manage the first seller's store.

**Expected:** Seller-owned store management works. Customers cannot perform
seller-only changes, and a seller cannot modify another seller's store.
Store creation should save the store with the seller as its owner and show it
in that seller's dashboard.

### 2. Product catalog management and CSV import

1. As the store owner, add a product with a unique product ID, name, price,
   stock, and availability.
2. Edit its price and stock, then confirm the updated values are shown.
3. Mark it unavailable and confirm shoppers do not see it as available.
4. Import `superstore_products.csv` and confirm the catalog is populated.
5. Import the same file again and check that matching product IDs update rather
   than creating duplicate products.
6. Delete the test product and confirm it is no longer returned.

**Expected:** Valid changes are saved; invalid product data is rejected;
re-importing matching IDs does not duplicate them. Product IDs are scoped to a
store.

### 3. Store-scoped product questions

1. Add distinct products to two stores.
2. As a customer, open the first store and ask for one of its products.
3. Ask about an item that exists only in the second store.
4. Change the first store's product price or stock, then ask again.
5. Ask a question that has no matching product.

**Expected:** Answers use evidence from the selected store only, reflect the
latest saved price and availability, and do not claim a product exists when no
match is found. Where product sources are shown, they correspond to the
products in the answer.

### 4. Store policies and cited answers

1. Add a supported `.txt` or `.md` policy file to a store.
2. Check that a draft or unapproved policy is not used as a public answer.
3. Approve/publish it and ask a question that the policy answers.
4. Replace the policy with different wording and ask the same question again.
5. Delete the policy and repeat the question.
6. Ask the same question in another store that has no such policy.

**Expected:** Only current, approved policy content for the selected store can
support an answer. Published policy answers show a source. Replaced or deleted
content is not cited, and an unsupported question receives an uncertainty/no
answer rather than an invented policy.

### 5. Text chat languages and answer sources

1. Ask a product question in English, Urdu, and Roman Urdu.
2. Ask for multiple matching products.
3. Ask about availability and about a product that is out of stock.
4. Ask a question unrelated to the catalog or policies.

**Expected:** Responses follow the requested language/script where supported,
product claims are grounded in retrieved products, availability reflects
current data, and unsupported information is not presented as fact.

### 6. Voice questions

1. Select English, Urdu, and Roman Urdu in turn.
2. Record a short question, stop recording, review the transcript, edit it, and
   send the corrected transcript.
3. Confirm the answer and source cards are displayed and try spoken playback.
4. Cancel a recording or request, then retry after a transcription failure.
5. Test microphone denial or unavailable browser speech output.

**Expected:** The selected language is used for transcription; the transcript
can be edited before submission; cancel stops/discards the current operation;
retry does not require recording again when a transcript request failed. Text
answers remain available if a browser speech voice is unavailable. Raw audio
and transcript storage is not part of this app.

### 7. Service availability and error handling

1. Open `http://127.0.0.1:8000/api/v1/health` while the API is running.
2. Temporarily test with MongoDB unavailable in a non-production environment.
3. Test an AI request with an invalid/missing test key only if safe to do so.
4. Restore the correct services and verify the app recovers.

**Expected:** Health and service failures are visible and understandable; the
app does not report a successful response when a required operation failed.
Do not disable TLS checks to work around database connection problems.

### 8. Demand counts and data handling

1. Ask about products in a test store and inspect the demand information
   available to the seller.
2. Confirm that the demand feature reports product-level counts as designed.
3. Review stored test data after the checks and remove temporary accounts,
   products, and policies.

**Expected:** Demand information is based on product mentions and does not
expose full customer questions. Remove all temporary test data after testing.

## Optional live-service check

From `server/`, run:

```powershell
node scripts/check-services.js
```

Add `--live` only when you intend to make small paid OpenRouter chat and
transcription requests:

```powershell
node scripts/check-services.js --live
```

This diagnostic is not a substitute for the full manual scenarios. Confirm the
database, vector index, model access, and spending limits before running live
checks. Do not run live checks against production data unless explicitly
approved.

## Test record

Copy this table into the project's test report or submission and fill it in
after testing. Do not leave expected results marked as actual results.

| Date | App version/commit | Environment | Test/check | Result | Notes |
|---|---|---|---|---|---|
| YYYY-MM-DD |  | Development/test | Server automated tests | Not run |  |
| YYYY-MM-DD |  | Development/test | Frontend lint and build | Not run |  |
| YYYY-MM-DD |  | Development/test | Manual end-to-end scenarios | Not run |  |
| YYYY-MM-DD |  | Development/test | Optional live-service check | Not run |  |

## Known testing limitations

- There is no configured automated browser end-to-end test command; the
  complete UI workflows above must currently be checked manually.
- Live MongoDB, vector search, OpenRouter, microphone, and browser speech
  behavior depend on the test environment and may not be covered by offline
  automated tests.
- Record environment-specific failures and limitations in the test report.
  Do not treat a skipped or blocked check as a pass.

# Authentication and authorization

This document describes the authentication flow implemented by the Express API. The Next.js app does not issue or store credentials itself; it sends same-origin requests to `/api/v1`, which the Next.js rewrite forwards to the API on `127.0.0.1:8000`.

## Account creation and sign-in

The browser's sign-in and sign-up forms call these endpoints:

| Endpoint | Behavior |
| --- | --- |
| `POST /api/v1/auth/register` | Creates an account and signs it in. |
| `POST /api/v1/auth/login` | Verifies credentials and signs the account in. |
| `GET /api/v1/auth/me` | Returns the current public user, or `null` when signed out. |
| `POST /api/v1/auth/logout` | Revokes the session and clears the cookie. |

Registration trims and lowercases the email, validates its format (up to 254 characters), and accepts passwords from 10 through 128 characters. A requested role of `seller` creates a seller account; all other role values become `customer`. MongoDB's unique email index prevents duplicate accounts. Successful registration signs the user in immediately.

Passwords are never stored in plain text. `hashPassword` generates a random 16-byte salt and derives a 64-byte key with Node.js `scrypt`; the stored value is `scrypt$<salt>$<hex-derived-key>`. Login validates the format and compares derived keys with `timingSafeEqual`. Invalid account or password combinations receive the same `401 Invalid email or password` response.

Registration and login share a process-local limit of 30 attempts per client IP in a fixed ten-minute window, starting with that IP's first attempt. This counter is in memory, so it resets when the API restarts and is not shared across API instances.

## Session lifecycle

On successful login or registration, the API creates a cryptographically random 32-byte token encoded as base64url. It sets the `retailone_session` cookie with:

- `HttpOnly`, so browser JavaScript cannot read the token.
- `SameSite=Lax`.
- `Secure` when `NODE_ENV=production`.
- `Path=/` and a seven-day maximum age.

For regular accounts, MongoDB stores only the SHA-256 hash of the token, the user's ID, and its expiry in the `sessions` collection. Each authenticated request hashes the cookie token and looks up a matching, unexpired session before loading the user. The `sessions.expiresAt` TTL index lets MongoDB remove expired records; authentication also checks expiry directly. Logout deletes the stored session and clears the cookie.

The frontend sends requests with same-origin credentials. The API rejects requests whose `Sec-Fetch-Site` header is `cross-site`; this supplements the cookie's `SameSite` behavior. The API does not implement email verification, password reset, or account recovery.

## Authorization

`requireUser` resolves the cookie-backed identity and returns `401 Please sign in` if no active session exists. `requireSeller` requires the authenticated role to be `seller` and otherwise returns `403 Seller access required`.

Seller routes also resolve the requested store and call the ownership check. A seller may manage a store only when its `ownerId` matches that account's ID. This check applies to store product creation/edit/delete/import, knowledge-source management, and seller insights. Customer accounts can use authenticated shopper routes, including store browsing, product browsing, chat, and knowledge search, but cannot use seller-management routes.

Store records, products, and knowledge data are scoped by the resolved store ID in database queries. Product IDs are unique within a store rather than across the whole database. Knowing a store slug or product ID does not grant seller access.

## Creating a store and the demo catalog

The seller dashboard creates a real store by sending `POST /api/v1/stores` with a JSON body such as:

```json
{
  "name": "North Market",
  "description": "A neighborhood grocery store"
}
```

The endpoint requires a signed-in seller. The API trims the name and description, limits them to 100 and 500 characters respectively, and rejects names shorter than two characters. It creates a slug from the name (lowercase, normalized, and hyphen-separated), then appends six random hexadecimal characters so stores with the same name can have distinct slugs. The store document records the seller's ID as `ownerId` and the creation time. MongoDB's unique `stores.slug` index enforces slug uniqueness. A successful response has status `201` and returns the public store fields: `id`, `slug`, `name`, `description`, `ownerId`, and `createdAt`.

The demo catalog is separate from this endpoint and is not a MongoDB store. `server/lib/demo.js` defines one fixed store (`demo-store`, slug `retailone-demo`) in code. On the first request for its products, `demoProducts()` reads `superstore_products.csv`, parses it with the normal product CSV parser, and caches the result in memory. Each product uses its CSV product ID as its ID, receives the fixed demo store ID, and uses the demo store's creation time as its update time. Demo users see this store in the store list and can browse its products, but the demo identity is a customer and cannot create stores or modify the catalog. Demo sessions and the parsed catalog are process-local; they are recreated when the API restarts.

Demo access is enabled when `NODE_ENV=development`, or when the environment is not production and the npm lifecycle event is `dev`. It uses the local account file described below; it does not require MongoDB to serve the demo store and product list.

## Development demo account

When demo mode is enabled, login can also verify the account in `server/.demo-account.json`. The file contains an email and scrypt password hash, not a plain-text password. A successful demo login gets a `demo_`-prefixed cookie token and a session held in the API process's memory; only the token hash is used as the map key. Demo sessions expire after seven days, are removed on logout, and are lost when the API restarts.

Demo mode is disabled in production. The demo identity is a customer, and its catalog is read-only, loaded from the supplied CSV, and does not require MongoDB. It cannot create stores, edit products, or manage policies.

## Public user data

Authentication responses use `publicUser`, which exposes the user ID, email, role, creation time, and demo flag. It does not return the password hash. Session tokens are only sent in the HTTP-only cookie, not in JSON responses.

Relevant implementation: `server/lib/auth.js` and the auth routes in `server/app.js`.

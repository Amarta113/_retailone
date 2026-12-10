# RetailOne web app

This is the Next.js frontend for RetailOne. See [the project README](../README.md) for account, catalog, policy, and deployment setup.

Run the Express server from `../server` first with `npm run dev`, then run `npm run dev` here. Open `http://localhost:3000`. The app uses same-origin `/api/v1` calls, which Next.js forwards to the local API on `127.0.0.1:8000`. Both processes must be running on the same machine with the current configuration.

The storefront, chat, account screens, and manager dashboard live in `app/`. Product and approved policy answers show source cards. Browser voice input records for at most 30 seconds, then shows an editable transcript before the shopper sends it through the same chat route as typed questions. Choose English, Urdu, or Roman Urdu before recording. Roman Urdu shoppers may need to rewrite an Urdu-script transcript in Latin letters. Spoken output uses the browser's speech engine; captions and text chat remain available when a suitable voice or microphone is unavailable.

If the website loads but chat fails, check `http://127.0.0.1:8000/api/v1/health` and run `node scripts/check-services.js --live` from `../server`. Microphone denial shows an error beside the voice controls and leaves the typed form enabled. The browser never receives an OpenRouter key or stores raw audio.

For deployment, expose one HTTPS origin through a reverse proxy to Next.js on port 3000. Keep Express on the same host at `127.0.0.1:8000`; the current rewrite depends on that address. Run `npm run build` and `npm run lint` here, and `npm test` in `../server` before release.

Before a public release, check the voice flow with real English, Urdu, and Roman Urdu speakers on the browsers customers will use. A generated English recording worked locally, but this machine could not produce genuine Urdu recordings. Also check that an English no-match answer stays in English and that every product named in a multi-product answer has a matching source card; the Step 6 snapshot in the project README records inconsistent results for those cases.

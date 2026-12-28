<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/f6d74b89-a516-4f41-af49-032f40b2b2a7

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Pionex Wallet & Trading

Open the **Pionex Wallet & Trading** navigation tab. This is separate from the
legacy terminal simulation and its demo NAV. Pionex orders are manual,
USDT-quoted SPOT orders; futures, borrowing, bots, transfers, and withdrawals are
not supported by this integration.

### Local/backend setup

1. Keep the existing `.env.local` entries and add the Pionex variables from
   `.env.example`. Never commit secrets or put exchange/admin credentials in
   `VITE_*` variables. `PIONEX_LIVE_TRADING_ENABLED=false` is the default.
2. Provide `PIONEX_API_KEY` and `PIONEX_API_SECRET` through the backend environment.
   Reading permission enables wallet/order reads. Trading permission is needed
   only for live placement/cancellation. Do not enable transfers/withdrawals.
3. Connect a dedicated PostgreSQL database using `DATABASE_URL`, then run
   `npm run pionex:migrate`. Migration 001 is additive and rerunnable. There is
   **no production in-memory fallback**: missing database/migration blocks
   all order writes, including paper orders, without blocking wallet reads.
   Take a database backup before applying migrations to an existing environment.
4. Configure Firebase Admin with application-default credentials, preferably
   workload identity on the hosting provider. For local development,
   `GOOGLE_APPLICATION_CREDENTIALS` may point to a service-account JSON file
   **outside this repository**. Set `FIREBASE_PROJECT_ID` to the same Firebase
   project as the client config. Never send this JSON or a private key in chat.
5. Set `TRADING_OWNER_UIDS` to the comma-separated Firebase UID(s) allowed to use
   the configured exchange account. Find your UID in Firebase Authentication or
   the signed-in Pionex page. A shared exchange key is not a multi-tenant
   exchange-account setup: all allowlisted owners can act on that account.
6. Set `TRADING_APP_ORIGINS` to the exact frontend origin(s), comma-separated,
   with no trailing slash. Restart the backend after environment changes.
7. Sign in with Google on the new page and use **Verify connection (read-only)**.
   This checks reading access, not trading permission, and submits no test trade.
   Firebase ID tokens authorize the API; Google Drive OAuth tokens do not.

Wallet overview uses `/api/v1/wallet/balancesFull`. Its category totals are
display-only; only `/api/v1/account/balances` free spot balances can fund orders.
Failed/partial reads stay unavailable, not zero. Imported cost basis and PnL are
unknown. USDT valuations are not guaranteed USD valuations.

### PAPER workflow

Initialize virtual balances explicitly (for example, `USDT=1000`), or copy free
spot amounts into the virtual balance editor and confirm reset. This never moves
real funds. Preview an order and confirm it to create a durable simulated order.
The simulator reserves funds, consumes fresh Pionex depth conservatively, models
partial/limit/IOC execution, charges the configured paper fee, and releases unused
reservations. Fee defaults to a **simulated** 10 bps, not the actual account tier.
Quote/queue modeling is approximate; stale or missing quotes never invent fills.
Paper matching runs server-side while the browser is closed.

Reset cancels paper open orders and replaces only virtual balances. Orders and
audit history remain. Real wallet reads remain available in PAPER mode.

### LIVE activation is a separate operator action

Keep LIVE disabled until the tests, production authentication, database, and
stable outbound-IP allowlist have been verified. Set an explicit symbol allowlist,
positive order/exposure caps in USDT, and a conservative fee allowance in bps
(`PIONEX_LIVE_FEE_ALLOWANCE_BPS`, greater than zero and at most 100).
Missing or malformed configuration blocks LIVE. Preview environments force
LIVE off. Do not provision production exchange keys into preview deployments.

The owner must explicitly arm LIVE and confirm each exact preview. Preview
tokens expire after 30 seconds. Balances and quotes are rechecked; market fees
and slippage are estimates, not guaranteed bounds. Use an explicitly selected
LIMIT/IOC order when a hard execution-price bound is required.

For this first manual release, **only one live application order may be active
per exchange account at a time**, across all owners. Wait for it to finish, or
cancel and reconcile it, before submitting another. Unpriced non-USDT spot
holdings conservatively block buying when exposure cannot be valued.

Acceptance is not a fill. Timeouts become UNKNOWN/reconciling and never
automatically retry a live write or fall back to paper execution. An uncertain
browser retry reuses its original idempotency key. Do not create a replacement
until order history resolves the previous attempt. Cancellation acknowledgments
also require exchange reconciliation. CLOSED without sufficient fill/cancel
evidence stays UNKNOWN. If an order cannot be resolved, inspect it directly at
Pionex and stop new submissions; do not delete its database record to bypass it.
Restart defaults to PAPER while continuing to reconcile outstanding live orders.
Switching to PAPER stops new live submissions, **not existing live orders**.

Reconciliation fetches bounded fill-history pages and fails closed if incomplete.
History below the ticket distinguishes application-owned orders from read-only
exchange-wide history. External/manual exchange orders are not cancellable here.
Database audit events are append-only from this application; protect and retain
them with database permissions/backups. The first-release store serializes a
single account's state under a PostgreSQL row lock; it is not a high-throughput
multi-account trading service.

### API and hosting

All `/api/pionex/*` routes require an allowlisted Firebase owner. Principal routes:
status, connection verification, wallet, symbols/quote, execution mode, order
preview/submission/list/detail/fills/cancel, paper account/reset, and read-only
exchange history. Private responses use `Cache-Control: no-store`.
Legacy Kraken gateway/outbound routes now require the same owner authorization;
unverified browser telemetry must not be treated as an exchange acknowledgment.

Deploy the Vite frontend on Vercel only after arranging an always-on Node backend,
PostgreSQL, and stable outbound IP for key restrictions. Use standard HTTPS/WSS
routes and validate proxy streaming; the legacy port-1000 market bridge still
needs hosting adaptation. Use **one Pionex egress worker/process per account/IP**
or coordinate a distributed request budget before scaling. Public scans and
private calls share the in-process weighted limiter and honor 429 cooldowns.
Deployment and paid infrastructure provisioning are not performed by this change.

Verification commands: `npm run pionex:selftest`, `npm run lint`, `npm run build`,
`npm run ohlc:selftest`, and `npm run backtest:selftest`. Pionex tests use synthetic
credentials, mocked exchange HTTP, and embedded PostgreSQL (PGlite); they never
connect to a real exchange account or submit live test orders. An actual hosted
PostgreSQL/Firebase/exchange acceptance check is still required before activation.

# Snooker's Club Shadnagar

A shared, three-table club desk. Next.js + Neon Postgres, deployed on Vercel in Singapore.

## At the desk
1. Unlock Staff access with the password from the private owner handoff.
2. Enter two to four player names on a free table. Existing names use their profiles; new names create a profile. Select Time or Frame, check the rate, and Start.
3. Record completed frames with + Frame. Choose Split equally or Loser pays on the running table.
4. Leave immediately bills that player and keeps the others playing. Stop & save bill ends the game and puts each remaining share on the player's balance. There is no payment/checkout form. Time rounds up to 30 minute blocks: English ₹125 per block; French ₹100 per block. Split billing shares each new block among players still present; completed frame charges work the same way.
5. Record money only when received: Bills has Paid cash / Paid UPI for the entire remaining bill; Customers has payment amount, cash/UPI, profile and history. Customer payments settle oldest bills first.
6. Reports selects a month in India time. Sales are games billed in that month; collections are money received in that month, including older credit. Outstanding includes all months. Export CSV downloads daily sales and collection totals.

Floor is public and exposes table availability and rates. Customer names, contact information and accounts require server-verified staff access. Staff sessions expire after 12 hours. Lock shared devices when done.

## Configuration
- Exactly three tables. Change names and default rates in Club & table settings. Running games retain their original rate.
- Incorrect starts can be cancelled on the table with a reason; the record remains in Bills.
- Logo and exact address can be added in settings. The provided Claude chat hides its logo attachment; no exact address was verified.
- Production starts with no customers, games, or payments. English main floor and upstairs are ₹250/hour; French main floor is ₹200/hour. Frame rates default to ₹100/frame and remain editable.
- Devices poll every 3 seconds while visible, refresh on focus/reconnect, and show interrupted connection state. Writes are blocked when stale; a failed network mutation retains its request ID for retry. No offline editing.

## Develop and verify
Install with `npm ci`. Copy `.env.example` to `.env.local` and configure a dedicated Neon project. Generate staff password/hash/signing secret once with `node scripts/create-access.mjs` (writes `.private/staff-access.txt`, excluded from Git). Apply the idempotent schema with `npm run migrate`. Run `npm run dev` (port 3016), `npm run typecheck`, `npm run build`.

`npm test` runs unit tests; run `node --env-file=.env.local --import tsx --test tests/*.test.ts` for the full suite against Neon. Integration tests create an isolated verification schema on the direct Neon hostname and remove only that schema. They test real billing/collection concurrency, idempotency, revisions, rate/name snapshots, public privacy and India reporting boundaries.

The private files, env files, test fixtures and local builds are excluded from Vercel uploads. Production Vercel environment variables are `DATABASE_URL`, `STAFF_PASSWORD_HASH`, `SESSION_SECRET`, all marked sensitive.

To rotate the staff password, generate a new hash/secret in a private local environment, update Vercel's sensitive variables and redeploy. Rotation of SESSION_SECRET invalidates existing sessions.

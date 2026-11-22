# Snooker's Club Shadnagar

A shared, three-table club desk. Next.js + Neon Postgres, deployed on Vercel in Singapore.

## At the desk
1. Unlock Staff access with the owner's password.
2. On a free table, press **Start session**. Players and rates are optional setup; the default is time billing at that table's rate. Names use existing profiles or create a new profile. Blank player rows are ignored.
3. Record completed frames with **+ Frame**. Optional split/payer settings appear for multiple players. **Leave** saves that player's share; **Stop & save bill** finishes the game. Time rounds up to the next minute, then whole rupees.
4. To record money or an extra charge, enter an amount and press **Received** or **Add bill** on a table or customer. No note, phone number or payment method is required. Optional Details lets you choose a person, note or cash/UPI. On a running table, extra charges join its final bill. Unnamed games remain table bills.
5. Receipts can be partial. Excess money stays as advance credit and applies to later bills. Customer receipts settle that person's oldest debt; table receipts settle that table's bills, including named shares. Bills also allow partial receipts. Noncash legacy corrections remain separate from money received.
6. Customer **History** shows bills, receipts and credit applications with balances. Reports use India dates: sales include game bills and standalone charges; collections count actual receipts on the receipt date. Unknown payment methods remain unspecified. Outstanding and advance credit cover all months. CSV includes the same totals.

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

## Deploying updates to Vercel
Use Node.js 24. Apply `scripts/schema.sql` to the target database before deploying code that needs new tables or columns. For a locally configured target, run `npm run migrate`; an HTTPS alternative is `node --env-file=.env.local scripts/migrate-http.mjs`. Both migrations are idempotent and run atomically. Legacy-write triggers keep the journal current during a staged release. Existing payments and signed corrections retain their dates and amounts. Use a separate database for Preview deployments.

Vercel runs `npm run build:vercel`. Its read-only preflight verifies the three required environment variables, database tables, player-departure and khata storage, migration backfill, and initial club settings before building. A missing migration stops the deployment with an actionable error instead of shipping a staff desk that returns 503. To check a local target explicitly, run `node --env-file=.env.local scripts/check-deployment.mjs`.

After deploying, verify both the public floor and staff access, including Customers, Bills, Reports and CSV export. A healthy public floor alone does not verify the staff database queries.

To rotate the staff password, generate a new hash/secret in a private local environment, update Vercel's sensitive variables and redeploy. Rotation of SESSION_SECRET invalidates existing sessions.

Edit or delete an entry from **History → More**. Saved game receipts have **Edit or delete game**; a running table has **Delete game**. Corrections rebuild balances and retain received money as credit when its bill is removed. Changed financial sources keep version history. Deleting a person archives the profile; **Show deleted people** lets you restore it without losing its account.

# Snooker's Club Shadnagar

Build brief approved by the owner on 13 October 2026.

## Outcome
A simple mobile-friendly club desk for three tables. Staff on multiple devices control the same live sessions and customer ledger. A shareable public floor shows table availability without names, phone numbers, or financial data.

## Workflow
Floor has exactly three editable tables, initially English · Main floor (₹250/hour), English · Upstairs (₹250/hour), French · Main floor (₹200/hour). Staff save names, hourly rates and frame rates. New sessions use 2–4 player slots, each a customer or a guest, and select time or frame billing. Rates are copied into the session and cannot change retroactively. Start time comes from the database. A subtle cue/ball animation plays once at start and respects reduced motion. Completed frame records can name the loser.

User steering: no freeze step or payment form. A single Stop action atomically ends the session, creates pending bill allocations, and frees the table. Split or loser pays is selected on the running table. All named players have customer profiles; new names create profiles automatically. Staff mark bills paid separately from Customers or Bills. Split divides the whole rupee total exactly with the remainder assigned to the first slots. Loser pays charges one selected player. All bill shares begin pending; later collections support full or partial payment. Frame billing requires at least one completed frame. A mistaken session may be cancelled with a recorded reason; cancellation is reversible via retained records and never deletes financial history.

Customers have names and optional phone numbers, a payment/history profile, and pending balances derived from allocations minus payment entries. Later collections settle oldest unpaid allocations, cannot exceed pending balance, and record cash/UPI. Customers with open credit remain available; archiving is not required in v1.

Bills show session snapshots, individual shares, payments, pending and printable receipt. Reports select an India calendar month and show billed sales, cash/UPI collected during that month, current outstanding, session count, table breakdown and daily sales/collection. CSV exports use the same filters and escape formula-injection characters. Sales and collections are distinct, including collection of earlier debt.

## Architecture
Next.js App Router on Vercel, React UI and accessible dialogs, Neon Postgres with parameterized queries and short pooled transactions. A 3-second polling interval for visible pages, immediate refresh after actions and on reconnect; explicit stale/offline indicator. No offline writes. Timers are derived from authoritative timestamp and server offset, not persisted browser counters. Public data endpoint excludes sensitive data. Staff authentication is verified on the server with a secure HttpOnly cookie; password hash and signing secret remain server-side. Login throttling is stored in Postgres. Same-origin checks protect mutations.

## Data integrity
Tables, customers, sessions, frames, session players, bill allocations, payments and audit entries are normalized. One unfinished session per table is enforced with a partial unique index. Session revision guards prevent stale frame/stop/bill edits. Database row locks serialize billing/collections. Mutations carry a UUID request identifier; retried requests return the original result without additional charges or frames. Monetary values are integer rupees with bounded input; time billing is ceil(elapsed seconds / 1800) × half the hourly rate, rounded to whole rupees. All amounts are recomputed server-side. History snapshots preserve customer/table names. Multi-device conflicts ask the operator to refresh and review.

## Presentation
Operate mode: warm off-white canvas, ink text, felt green controls, understated wood/gold detail and large readable timers. Four views: Floor, Customers, Bills, Reports. Mobile navigation, clear empty/error/loading states, keyboard focus, accessible labels and responsive sheets. No fake customers or sales. Logo attachment is hidden in the shared chat; retain an editable club identity and use the original logo only if recoverable. Exact address has not been verified and will not be invented.

## Verification and release
Tests cover rounding, exact splits, credit constraints, old-debt collections, concurrent starts/stops/collections, idempotent retries, login/access boundaries and India month boundaries. Verify database migrations on dedicated Neon project; run build/typecheck/tests; exercise workflows against real Postgres test branch; verify two-device polling, public privacy, staff login, mobile and desktop in browser. Deploy production only with real database/auth configuration, then smoke test the deployed API and UI. Keep generated staff credentials in a private local file for owner handoff; never commit secrets.

User steering: English big tables ₹250/hour; one upstairs. French small table ₹200/hour. Floor names remain editable.

Final user steering: bill in 30 minute blocks; staff counts completed frames manually. Visible Leave checkpoints active players' shares and publishes the departing bill, while the remaining timer continues. Only two staff/devices expected. Password explicitly set by owner; private GitHub push and production deployment authorized.

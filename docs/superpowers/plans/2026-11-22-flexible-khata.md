# Flexible khata implementation plan

**Goal:** One amount input, Received and Add bill, on a person or table. All secondary details optional. Partial payments, anonymous bills and advance credit must reconcile.
**Architecture:** Preserve existing game/departure records. Add an append-only financial ledger with explicit settlement applications, backfilled idempotently from existing charges, payments and signed corrections. Transactions and request IDs remain atomic. No fabricated customers or receipts.
**Stack:** Next.js 16, React 19, PostgreSQL/Neon, existing styles.
**Owner direction:** Latest simplify instruction supersedes earlier requirement for named players and payment-method selection. Excess receipts stay as credit. Unknown method remains unspecified.
**Constraints:** No production test records; preserve existing records. Only additive migration. Existing per-minute/frame and split/departure rules stay. Optional extras on running games included in final bill. Production push already authorized after verification.

## Task 1: Financial storage, actions and reads

Own lib/actions.ts, lib/read.ts, lib/types.ts, new ledger helper, scripts/schema.sql, scripts/check-deployment.mjs, tests/actions.test.ts and new financial tests.

Implement additive ledger/application storage and idempotent backfill. Preserve legacy payment dates, corrections and allocation links. Anonymous legacy bills become collectible without inventing payments. Provide simple `khata` action targeting customerId OR tableId, direction received/bill, amount, optional note and optional cash/upi method. For running tables Add bill is a game extra allocated when billed; Received on a table pays outstanding table/session debts and preserves excess as table credit. Named customer balances and anonymous table balances remain identifiable; bill payment settles named shares without silently losing or duplicating credit. Provide bill partial payment support. Apply advance credits to future debts atomically, avoiding cross-customer transfers. Keep compatibility aliases for existing collect/pay_bill/adjustment routes as appropriate. Unspecified method is not cash.

Read contract: customer.pending signed balance (negative means credit), customer.billed, paid, visits; table.balance signed table-account balance; running session.extras total; bill.total and paid (settled amount, explicit collected if different). Summary outstanding positive balances and advance credit separately; receipt totals cash/upi/unspecified; sales include standalone bills. Unified history chronological entries with running balance and correct opening balance before month, count includes all entries. Export report remains reconciled. Preserve public response privacy.

Test partial/standalone/advance receipts; anonymous bills; migration idempotency preserving legacy; corrections not cash; retries and concurrent writes; extras/departures and exact conservation; report dates. Read installed Next guide before relevant code. Run typecheck and meaningful integration tests in isolated schema. Do not deploy/commit.

## Task 2: Simple interface

Own components and app styles, API export if necessary. Replace complex profile payment and adjustment panels with shared Amount, Received, Add bill control. Details (note/method) in one optional disclosure, history secondary. Put same control on tables, usable with no player names, and on bills for partial payment. Show Amount owed / Credit rather than negative pending. Keep existing operating UI and mobile responsiveness. Integrate Task 1 contract, refresh newly saved history. No default fake cash method. Update documentation.

## Task 3: Verification and release

Review full unpushed changes. Run tests, typecheck, deployment preflight/build and diff check. Use Chrome desktop/mobile on isolated data for main flows. Apply reviewed additive migration to production, deploy and verify without creating production financial records. Commit selected source/docs/skill install files, push authorized branch and confirm remote and Vercel status.

## Added owner requirement: edit and delete

Owner explicitly chose all: khata bills/payments, customers and game records. Preserve saved money history: manual entries are revised/voided with an audit trail; games can be corrected/voided and their received money remains credit; customer deletion archives the profile while retaining its account and allowing restoration. Keep controls secondary so the main amount flow stays simple. Rebuild affected settlements atomically and test edit/void/retry effects, including table receipt attribution and overpayments.

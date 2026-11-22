import type { PoolClient } from "pg";
import { ClubError } from "./db";

type Entry = {
  customerId?: string | null;
  tableId?: number | null;
  sessionId?: string | null;
  allocationId?: string | null;
  sourceKey?: string;
  kind: "game" | "charge" | "receipt" | "correction" | "transfer";
  amount: number;
  note?: string;
  method?: "cash" | "upi" | null;
  cashOrigin?: boolean;
  requestId?: string;
};

export async function addEntry(c: PoolClient, e: Entry) {
  if (!e.amount) return;
  return (
    await c.query(
      `INSERT INTO khata_entries(source_key,customer_id,table_id,session_id,allocation_id,kind,amount,note,method,cash_origin,request_id,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE(NULLIF(current_setting('club.replay_time',true),'')::timestamptz,clock_timestamp())) ON CONFLICT(source_key) DO NOTHING RETURNING id`,
      [
        e.sourceKey ?? null,
        e.customerId ?? null,
        e.tableId ?? null,
        e.sessionId ?? null,
        e.allocationId ?? null,
        e.kind,
        e.amount,
        e.note ?? "",
        e.method ?? null,
        e.cashOrigin ?? e.kind === "receipt",
        e.requestId ?? null,
      ],
    )
  ).rows[0]?.id as string | undefined;
}

export async function apply(
  c: PoolClient,
  debit: string,
  credit: string,
  amount: number,
) {
  if (amount <= 0) return;
  await c.query(
    `INSERT INTO khata_applications(debit_id,credit_id,amount) VALUES($1,$2,$3)
    ON CONFLICT(debit_id,credit_id) DO UPDATE SET amount=khata_applications.amount+EXCLUDED.amount`,
    [debit, credit, amount],
  );
}

// All callers hold the same transaction advisory lock as game mutations.
// Credits can settle only their own account; a table-to-player transfer below
// records both sides explicitly and can fund only debts from that table.
export async function reconcileAccount(
  c: PoolClient,
  customerId?: string | null,
  tableId?: number,
) {
  const rows = (
    await c.query(
      `SELECT e.*,
    abs(e.amount)-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE
      (e.amount>0 AND a.debit_id=e.id) OR (e.amount<0 AND a.credit_id=e.id)),0)::int AS available
    FROM active_khata_entries e WHERE ($1::uuid IS NOT NULL AND e.customer_id=$1) OR
      ($1::uuid IS NULL AND e.customer_id IS NULL AND e.table_id=$2)
    ORDER BY e.created_at,e.id`,
      [customerId ?? null, tableId ?? null],
    )
  ).rows;
  const debts = rows.filter((e) => e.amount > 0 && e.available > 0);
  for (const credit of rows.filter((e) => e.amount < 0 && e.available > 0)) {
    for (const debt of debts) {
      const n = Math.min(debt.available, credit.available);
      if (n > 0) {
        await apply(c, debt.id, credit.id, n);
        debt.available -= n;
        credit.available -= n;
      }
      if (!credit.available) break;
    }
  }
}

export async function useTableCredit(c: PoolClient, tableId: number) {
  await reconcileAccount(c, null, tableId);
  const credits = (
    await c.query(
      `SELECT e.*,-e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.credit_id=e.id),0)::int AS available
    FROM active_khata_entries e WHERE e.customer_id IS NULL AND e.table_id=$1 AND e.amount<0 ORDER BY e.created_at,e.id`,
      [tableId],
    )
  ).rows;
  const debts = (await outstanding(c, { tableId })).filter(
    (e) => e.customer_id,
  );
  for (const credit of credits) {
    for (const debt of debts) {
      const n = Math.min(credit.available, debt.available);
      if (n > 0) {
        const tableSide = await addEntry(c, {
          tableId,
          sessionId: debt.session_id,
          kind: "transfer",
          amount: n,
          note: "Credit applied to table bill",
        });
        const playerSide = await addEntry(c, {
          customerId: debt.customer_id,
          tableId,
          sessionId: debt.session_id,
          kind: "transfer",
          amount: -n,
          note: "Table credit applied",
          cashOrigin: credit.cash_origin,
          method: credit.method,
        });
        await apply(c, tableSide!, credit.id, n);
        await apply(c, debt.id, playerSide!, n);
        debt.available -= n;
        credit.available -= n;
      }
      if (credit.available <= 0) break;
    }
  }
}

export async function outstanding(
  c: PoolClient,
  target: { customerId?: string; tableId?: number; sessionId?: string },
) {
  return (
    await c.query(
      `SELECT e.*,e.amount-COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE a.debit_id=e.id),0)::int AS available
    FROM active_khata_entries e WHERE e.amount>0 AND e.kind<>'transfer' AND
      ($1::uuid IS NULL OR e.customer_id=$1) AND ($2::int IS NULL OR e.table_id=$2) AND ($3::uuid IS NULL OR e.session_id=$3)
    ORDER BY e.created_at,e.id`,
      [
        target.customerId ?? null,
        target.tableId ?? null,
        target.sessionId ?? null,
      ],
    )
  ).rows.filter((e) => e.available > 0);
}

export async function receive(
  c: PoolClient,
  target: { customerId?: string; tableId?: number; sessionId?: string },
  amount: number | undefined,
  method: "cash" | "upi" | undefined,
  note: string,
  requestId: string,
  capped = false,
) {
  if (target.customerId) {
    const exists = await c.query("SELECT id FROM customers WHERE id=$1", [
      target.customerId,
    ]);
    if (!exists.rowCount) throw new ClubError("Customer no longer exists");
    await reconcileAccount(c, target.customerId);
    if (capped) {
      const rows = await outstanding(c, target);
      if ((amount ?? 0) > rows.reduce((n, e) => n + e.available, 0))
        throw new ClubError(
          "Payment exceeds the current pending balance. Refresh and check.",
          409,
        );
    }
    await addEntry(c, {
      customerId: target.customerId,
      kind: "receipt",
      amount: -amount!,
      method,
      note,
      requestId,
    });
    await reconcileAccount(c, target.customerId);
    return amount!;
  }
  let tableId = target.tableId;
  if (target.sessionId) {
    const s = (
      await c.query("SELECT table_id,status FROM sessions WHERE id=$1", [
        target.sessionId,
      ])
    ).rows[0];
    if (!s || s.status === "cancelled")
      throw new ClubError("This bill cannot receive a payment");
    tableId = s.table_id;
  }
  if (
    !tableId ||
    !(await c.query("SELECT id FROM club_tables WHERE id=$1", [tableId]))
      .rowCount
  )
    throw new ClubError("Table no longer exists");
  await useTableCredit(c, tableId);
  const debts = await outstanding(c, target);
  const pending = debts.reduce((n, e) => n + e.available, 0);
  let left = amount ?? pending;
  const received = left;
  if (left < 1) throw new ClubError("This balance is already settled", 409);
  // A receipt can cover several player accounts. Each slice is explicitly
  // attributed and applied to the selected bill, never to unrelated old debt.
  for (const debt of debts) {
    const n = Math.min(left, debt.available);
    if (n > 0) {
      const receipt = await addEntry(c, {
        customerId: debt.customer_id,
        tableId,
        sessionId: debt.session_id,
        kind: "receipt",
        amount: -n,
        method,
        note,
        requestId,
      });
      await apply(c, debt.id, receipt!, n);
      left -= n;
    }
    if (!left) break;
  }
  if (left)
    await addEntry(c, {
      tableId,
      kind: "receipt",
      amount: -left,
      method,
      note,
      requestId,
    });
  await useTableCredit(c, tableId);
  return received;
}

export async function recordSessionDebts(c: PoolClient, sessionId: string) {
  const s = (await c.query("SELECT * FROM sessions WHERE id=$1", [sessionId]))
    .rows[0];
  const allocations = (
    await c.query(
      "SELECT * FROM allocations WHERE session_id=$1 ORDER BY created_at,id",
      [sessionId],
    )
  ).rows;
  for (const a of allocations) {
    await addEntry(c, {
      sourceKey: "allocation:" + a.id,
      customerId: a.customer_id,
      tableId: s.table_id,
      sessionId,
      allocationId: a.id,
      kind: "game",
      amount: a.amount,
      note: s.table_name,
    });
    await reconcileAccount(c, a.customer_id);
  }
  if (s.status === "billed") {
    const anonymous = s.total - allocations.reduce((n, a) => n + a.amount, 0);
    if (anonymous > 0)
      await addEntry(c, {
        sourceKey: "anonymous:" + s.id,
        tableId: s.table_id,
        sessionId,
        kind: "game",
        amount: anonymous,
        note: s.table_name,
      });
  }
  await useTableCredit(c, s.table_id);
}

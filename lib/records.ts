import type { PoolClient } from "pg";
import { ClubError } from "./db";
import {
  addEntry,
  apply,
  outstanding,
  receive,
  reconcileAccount,
  useTableCredit,
} from "./ledger";
import { splitTotal } from "./billing";
type Source = {
  kind: "charge" | "receipt" | "extra";
  customerId?: string;
  tableId?: number;
  sessionId?: string;
  amount: number;
  note?: string;
  method?: string;
};
export async function registerRecord(c: PoolClient, id: string, s: Source) {
  const slices = (
    await c.query(
      'SELECT customer_id AS "customerId",table_id AS "tableId",session_id AS "sessionId",abs(amount) AS amount FROM khata_entries WHERE request_id=$1 ORDER BY created_at,id',
      [id],
    )
  ).rows;
  await c.query(
    `INSERT INTO financial_records(id,kind,customer_id,table_id,session_id,amount,note,method,attribution)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [
      id,
      s.kind,
      s.customerId ?? null,
      s.tableId ?? null,
      s.sessionId ?? null,
      s.amount,
      s.note ?? "",
      s.method ?? null,
      JSON.stringify(s.sessionId && s.kind === "receipt" ? slices : []),
    ],
  );
  await c.query("UPDATE khata_entries SET record_id=$1 WHERE request_id=$1", [
    id,
  ]);
  await c.query(
    "INSERT INTO financial_record_versions(record_id,revision,data) SELECT id,revision,to_jsonb(r) FROM financial_records r WHERE id=$1 ON CONFLICT DO NOTHING",
    [id],
  );
}

// Original records/versions are retained. Applications and transfer/slice rows
// are derived projections, rebuilt atomically in chronological source order.
export async function rebuildSettlements(c: PoolClient) {
  const base = (
    await c.query(
      "SELECT * FROM khata_entries WHERE NOT voided AND record_id IS NULL AND kind<>'transfer' ORDER BY created_at,id",
    )
  ).rows;
  const records = (
    await c.query(
      "SELECT * FROM financial_records WHERE NOT voided AND kind<>'extra' ORDER BY created_at,id",
    )
  ).rows;
  await c.query("DELETE FROM khata_applications");
  await c.query(
    "DELETE FROM khata_entries WHERE kind='transfer' OR (record_id IS NOT NULL AND source_key IS NULL)",
  );
  await c.query("UPDATE khata_entries SET voided=true WHERE NOT voided");
  const events = [
    ...base.map((row) => ({ row, base: true })),
    ...records.map((row) => ({ row, base: false })),
  ].sort(
    (a, b) =>
      new Date(a.row.created_at).getTime() -
        new Date(b.row.created_at).getTime() ||
      a.row.id.localeCompare(b.row.id),
  );
  for (const { row: r, base: isBase } of events) {
    await c.query("SELECT set_config('club.replay_time',$1,true)", [
      new Date(r.created_at).toISOString(),
    ]);
    if (isBase) {
      await c.query("UPDATE khata_entries SET voided=false WHERE id=$1", [
        r.id,
      ]);
      if (r.customer_id) await reconcileAccount(c, r.customer_id);
      if (r.table_id) await useTableCredit(c, r.table_id);
      continue;
    }
    if (r.kind === "charge") {
      await addEntry(c, {
        customerId: r.customer_id,
        tableId: r.table_id,
        kind: "charge",
        amount: r.amount,
        note: r.note,
        requestId: r.id,
      });
    } else if (r.session_id && r.attribution.length) {
      const weights = r.attribution.map((s: { amount: number }) =>
        Number(s.amount),
      );
      const sum = weights.reduce((n: number, v: number) => n + v, 0);
      const shares = weights.map((v: number) =>
        Math.floor((r.amount * v) / sum),
      );
      for (
        let i = 0,
          left = r.amount - shares.reduce((n: number, v: number) => n + v, 0);
        left > 0;
        i++, left--
      )
        shares[i % shares.length]++;
      for (const [i, slice] of r.attribution.entries()) {
        if (!shares[i]) continue;
        const credit = await addEntry(c, {
          customerId: slice.customerId,
          tableId: slice.tableId ?? r.table_id,
          sessionId: r.session_id,
          kind: "receipt",
          amount: -shares[i],
          method: r.method,
          note: r.note,
          requestId: r.id,
        });
        let left = shares[i];
        const debts = await outstanding(c, {
          sessionId: r.session_id,
          ...(slice.customerId ? { customerId: slice.customerId } : {}),
        });
        for (const debt of debts.filter(
          (d) => (d.customer_id ?? null) === (slice.customerId ?? null),
        )) {
          const n = Math.min(left, debt.available);
          await apply(c, debt.id, credit!, n);
          left -= n;
          if (!left) break;
        }
        if (slice.customerId) await reconcileAccount(c, slice.customerId);
      }
    } else {
      await receive(
        c,
        {
          customerId: r.customer_id ?? undefined,
          tableId: r.table_id ?? undefined,
        },
        r.amount,
        r.method ?? undefined,
        r.note,
        r.id,
      );
    }
    await c.query(
      "UPDATE khata_entries SET record_id=$1,created_at=$2 WHERE request_id=$1 AND source_key IS NULL",
      [r.id, r.created_at],
    );
    if (r.customer_id) await reconcileAccount(c, r.customer_id);
    if (r.table_id) await useTableCredit(c, r.table_id);
  }
  await c.query("SELECT set_config('club.replay_time','',true)");
}

export async function changeRecord(
  c: PoolClient,
  a: {
    recordId: string;
    revision: number;
    amount?: number;
    note?: string;
    method?: string;
  },
  deleting: boolean,
) {
  const r = (
    await c.query("SELECT * FROM financial_records WHERE id=$1 FOR UPDATE", [
      a.recordId,
    ])
  ).rows[0];
  if (!r || r.voided || r.revision !== a.revision)
    throw new ClubError("This entry changed. Refresh history and check.", 409);
  if (r.kind === "extra") {
    const extra = (
      await c.query("SELECT * FROM session_extras WHERE request_id=$1", [r.id])
    ).rows[0];
    const s = (
      await c.query("SELECT * FROM sessions WHERE id=$1", [r.session_id])
    ).rows[0];
    const billed = (
      await c.query(
        "SELECT 1 FROM session_players WHERE session_id=$1 AND left_at>=$2 LIMIT 1",
        [s.id, extra.created_at],
      )
    ).rowCount;
    if (s.status !== "running" || billed)
      throw new ClubError(
        "This extra is already billed. Edit the saved game bill instead.",
        409,
      );
    await c.query(
      "UPDATE session_extras SET amount=$2,note=$3,voided=$4 WHERE id=$1",
      [extra.id, a.amount ?? r.amount, a.note ?? r.note, deleting],
    );
    await c.query("UPDATE sessions SET revision=revision+1 WHERE id=$1", [
      s.id,
    ]);
  }
  await c.query(
    "UPDATE financial_records SET amount=$2,note=$3,method=$4,voided=$5,revision=revision+1 WHERE id=$1",
    [
      r.id,
      a.amount ?? r.amount,
      a.note ?? r.note,
      deleting ? r.method : (a.method ?? null),
      deleting,
    ],
  );
  await c.query(
    "INSERT INTO financial_record_versions(record_id,revision,data) SELECT id,revision,to_jsonb(r) FROM financial_records r WHERE id=$1",
    [r.id],
  );
  if (r.kind !== "extra") await rebuildSettlements(c);
}

export async function changeGame(
  c: PoolClient,
  a: { sessionId: string; revision: number; total?: number; reason?: string },
  deleting: boolean,
) {
  const s = (
    await c.query("SELECT * FROM sessions WHERE id=$1 FOR UPDATE", [
      a.sessionId,
    ])
  ).rows[0];
  if (!s || s.revision !== a.revision || s.status === "cancelled")
    throw new ClubError("This game changed. Refresh and check.", 409);
  if (!deleting && s.status !== "billed")
    throw new ClubError("Finish the game before editing its bill");
  const allocations = (
    await c.query(
      "SELECT * FROM allocations WHERE session_id=$1 ORDER BY created_at,id",
      [s.id],
    )
  ).rows;
  await c.query(
    "INSERT INTO audit(action,target,details) VALUES('game_before_change',$1,$2)",
    [s.id, JSON.stringify({ session: s, allocations })],
  );
  if (deleting) {
    await c.query(
      "UPDATE sessions SET status='cancelled',ended_at=COALESCE(ended_at,clock_timestamp()),total=0,cancel_reason=$2,revision=revision+1 WHERE id=$1",
      [s.id, a.reason || "Deleted by staff"],
    );
    await c.query(
      "UPDATE khata_entries SET voided=true WHERE session_id=$1 AND kind='game'",
      [s.id],
    );
    await c.query("UPDATE session_extras SET voided=true WHERE session_id=$1", [
      s.id,
    ]);
    await c.query(
      "UPDATE financial_records SET voided=true,revision=revision+1 WHERE session_id=$1 AND kind='extra' AND NOT voided",
      [s.id],
    );
    await c.query(
      "INSERT INTO financial_record_versions(record_id,revision,data) SELECT id,revision,to_jsonb(r) FROM financial_records r WHERE session_id=$1 AND kind='extra' ON CONFLICT DO NOTHING",
      [s.id],
    );
  } else {
    const total = a.total!;
    if (allocations.length) {
      const sum = allocations.reduce((n, r) => n + r.amount, 0);
      const shares = sum
        ? allocations.map((r) => Math.floor((total * r.amount) / sum))
        : splitTotal(total, allocations.length);
      for (
        let i = 0, left = total - shares.reduce((n, v) => n + v, 0);
        left > 0;
        i++, left--
      )
        shares[i % shares.length]++;
      for (const [i, row] of allocations.entries()) {
        await c.query("UPDATE allocations SET amount=$2 WHERE id=$1", [
          row.id,
          shares[i],
        ]);
        const key = "allocation:" + row.id;
        if (shares[i] > 0) {
          await addEntry(c, {
            sourceKey: key,
            customerId: row.customer_id,
            tableId: s.table_id,
            sessionId: s.id,
            allocationId: row.id,
            kind: "game",
            amount: shares[i],
            note: s.table_name,
          });
          await c.query(
            "UPDATE khata_entries SET amount=$2,voided=false WHERE source_key=$1",
            [key, shares[i]],
          );
        } else
          await c.query(
            "UPDATE khata_entries SET voided=true WHERE source_key=$1",
            [key],
          );
      }
    } else if (total > 0) {
      await addEntry(c, {
        sourceKey: "anonymous:" + s.id,
        tableId: s.table_id,
        sessionId: s.id,
        kind: "game",
        amount: total,
        note: s.table_name,
      });
      await c.query(
        "UPDATE khata_entries SET amount=$2,voided=false WHERE source_key=$1",
        ["anonymous:" + s.id, total],
      );
    } else
      await c.query(
        "UPDATE khata_entries SET voided=true WHERE source_key=$1",
        ["anonymous:" + s.id],
      );
    await c.query(
      "UPDATE sessions SET total=$2,revision=revision+1 WHERE id=$1",
      [s.id, total],
    );
  }
  await rebuildSettlements(c);
}

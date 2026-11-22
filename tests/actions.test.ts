import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { runAction } from "../lib/actions";
import { db } from "../lib/db";
import { snapshot } from "../lib/read";
const enabled = !!process.env.DATABASE_URL;
test(
  "real Postgres protects concurrent sessions, billing and credit collection",
  { skip: !enabled },
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.hostname = url.hostname.replace("-pooler", "");
    const admin = new pg.Pool({ connectionString: url.toString(), max: 1 });
    const schema = "club_verify_" + Date.now();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set("options", `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    try {
      await db().query(await readFile("scripts/schema.sql", "utf8"));
      const act = async (input: Record<string, unknown>, id = randomUUID()) =>
        (await runAction({ id, ...input })) as {
          sessionId?: string;
          customerId?: string;
        };
      const start = {
        type: "start",
        tableId: 1,
        billing: "frame",
        rate: 100,
        players: [{ name: "Verification A" }, { name: "Verification B" }],
      };
      const request = randomUUID();
      const first = await act(start, request);
      assert.ok(first.sessionId);
      assert.deepEqual(await act(start, request), first);
      await assert.rejects(act({ ...start, rate: 200 }, request), /request/i);
      const s = first.sessionId!;
      await act({ type: "frame", sessionId: s, revision: 0, loser: 1 });
      await assert.rejects(
        act({ type: "frame", sessionId: s, revision: 0, loser: 1 }),
        /changed/i,
      );
      await act({
        type: "settlement",
        sessionId: s,
        revision: 1,
        settlement: "ltp",
        payer: 1,
      });
      await act({
        type: "table",
        tableId: 1,
        name: "Renamed",
        hourlyRate: 350,
        frameRate: 200,
      });
      const stopId = randomUUID();
      await act({ type: "stop", sessionId: s, revision: 2 }, stopId);
      await act({ type: "stop", sessionId: s, revision: 2 }, stopId);
      const session = (
        await db().query("SELECT * FROM sessions WHERE id=$1", [s])
      ).rows[0];
      assert.equal(session.total, 100);
      assert.equal(session.table_name, "English · Main floor");
      assert.equal(session.rate, 100);
      const allocations = (
        await db().query(
          "SELECT * FROM allocations WHERE session_id=$1 ORDER BY amount DESC",
          [s],
        )
      ).rows;
      assert.equal(allocations[0].amount, 100);
      assert.equal(allocations[1].amount, 0);
      const customerId = allocations[0].customer_id;
      const outcomes = await Promise.allSettled([
        act({ type: "collect", customerId, amount: 80, method: "cash" }),
        act({ type: "collect", customerId, amount: 80, method: "upi" }),
      ]);
      assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
      const payId = randomUUID();
      await act(
        { type: "collect", customerId, amount: 20, method: "upi" },
        payId,
      );
      await act(
        { type: "collect", customerId, amount: 20, method: "upi" },
        payId,
      );
      const sum = (
        await db().query(
          "SELECT -sum(amount)::int AS n FROM khata_entries WHERE kind='receipt'",
        )
      ).rows[0].n;
      assert.equal(sum, 100);
      await db().query(
        "UPDATE sessions SET started_at='2026-09-30T17:30:00Z',ended_at='2026-09-30T18:29:59Z' WHERE id=$1",
        [s],
      );
      await db().query(
        "UPDATE khata_entries SET created_at='2026-09-30T18:30:00Z' WHERE kind='receipt'",
      );
      const october = await snapshot(true, "2026-10");
      assert.equal(october.summary!.sales, 0);
      assert.equal(october.summary!.collected, 100);
      assert.equal(october.summary!.pending, 0);
      const september = await snapshot(true, "2026-09");
      assert.equal(september.summary!.sales, 100);
      assert.equal(september.summary!.collected, 0);
      const publicView = await snapshot(false, "2026-10");
      assert.equal("customers" in publicView, false);
      assert.equal("bills" in publicView, false);
      assert.equal(
        JSON.stringify(publicView).includes("Verification A"),
        false,
      );
      const existing = (
        await db().query(
          "SELECT customer_id,name FROM session_players WHERE session_id=$1 ORDER BY position",
          [s],
        )
      ).rows.map((p) => ({ customerId: p.customer_id, name: p.name }));
      const concurrent = await Promise.allSettled([
        act({ ...start, tableId: 2, players: existing }),
        act({ ...start, tableId: 2, players: existing }),
      ]);
      assert.equal(
        concurrent.filter((o) => o.status === "fulfilled").length,
        1,
      );
      const running = (
        await db().query("SELECT * FROM sessions WHERE status='running'")
      ).rows[0];
      await act({
        type: "cancel",
        sessionId: running.id,
        revision: 0,
        reason: "Verification only",
      });
      assert.equal(
        (
          await db().query(
            "SELECT count(*)::int AS n FROM sessions WHERE status='cancelled'",
          )
        ).rows[0].n,
        1,
      );
      // All fixtures remain within the isolated verification schema.
      const timed = await act({
        ...start,
        billing: "time",
        rate: 250,
        players: [{ name: "Departure A" }, { name: "Departure B" }],
      });
      const timedId = timed.sessionId!;
      await db().query(
        "UPDATE sessions SET started_at=clock_timestamp()-interval '19 minutes 30 seconds' WHERE id=$1",
        [timedId],
      );
      const leaveRequest = randomUUID();
      const leave = {
        type: "leave",
        sessionId: timedId,
        revision: 0,
        position: 0,
      };
      const departure = await runAction({ id: leaveRequest, ...leave });
      // 20 billed minutes at ₹250/hour = ₹83, split as ₹42 + ₹41.
      assert.equal(departure.playerBill, 42);
      assert.equal(departure.playerName, "Departure A");
      assert.deepEqual(
        await runAction({ id: leaveRequest, ...leave }),
        departure,
      );
      await assert.rejects(act({ ...leave, revision: 1 }), /already left/i);
      const checkpoint = (
        await db().query(
          "SELECT * FROM session_players WHERE session_id=$1 ORDER BY position",
          [timedId],
        )
      ).rows;
      assert.equal(checkpoint[0].accrued_amount, 42);
      assert.ok(checkpoint[0].left_at);
      assert.equal(checkpoint[1].accrued_amount, 41);
      assert.equal(checkpoint[1].left_at, null);
      assert.equal(
        (await db().query("SELECT status FROM sessions WHERE id=$1", [timedId]))
          .rows[0].status,
        "running",
      );
      await act({
        type: "collect",
        customerId: checkpoint[0].customer_id,
        amount: 42,
        method: "cash",
      });
      await assert.rejects(
        act({
          type: "cancel",
          sessionId: timedId,
          revision: 1,
          reason: "Do not lose a paid bill",
        }),
        /already been billed/i,
      );
      await db().query(
        "UPDATE sessions SET started_at=clock_timestamp()-interval '39 minutes 30 seconds' WHERE id=$1",
        [timedId],
      );
      await act({ type: "stop", sessionId: timedId, revision: 1 });
      const timedAllocations = (
        await db().query(
          "SELECT amount FROM allocations WHERE session_id=$1 ORDER BY amount",
          [timedId],
        )
      ).rows;
      assert.deepEqual(
        timedAllocations.map((r) => r.amount),
        [42, 125],
      );
      assert.equal(
        (await db().query("SELECT total FROM sessions WHERE id=$1", [timedId]))
          .rows[0].total,
        167,
      );
      await act({ type: "pay_bill", sessionId: timedId, method: "upi" });
      assert.equal(
        (
          await db().query(
            "SELECT sum(collected)::int AS n FROM khata_settled WHERE session_id=$1",
            [timedId],
          )
        ).rows[0].n,
        167,
      );
      assert.equal(
        (
          await db().query(
            "SELECT count(*)::int AS n FROM allocations WHERE session_id=$1",
            [timedId],
          )
        ).rows[0].n,
        2,
      );

      const manual = await act({
        ...start,
        players: [
          { name: "Frame departure A" },
          { name: "Frame departure B" },
          { name: "Frame departure C" },
        ],
      });
      const manualId = manual.sessionId!;
      const zeroDeparture = await runAction({
        id: randomUUID(),
        type: "leave",
        sessionId: manualId,
        revision: 0,
        position: 0,
      });
      assert.equal(zeroDeparture.playerBill, 0);
      await assert.rejects(
        act({
          type: "settlement",
          sessionId: manualId,
          revision: 1,
          settlement: "ltp",
          payer: 0,
        }),
        /select/i,
      );
      await assert.rejects(
        act({ type: "frame", sessionId: manualId, revision: 1, loser: 0 }),
        /choose/i,
      );
      await act({ type: "frame", sessionId: manualId, revision: 1, loser: 2 });
      await act({
        type: "settlement",
        sessionId: manualId,
        revision: 2,
        settlement: "ltp",
        payer: 2,
      });
      const payerDeparture = await runAction({
        id: randomUUID(),
        type: "leave",
        sessionId: manualId,
        revision: 3,
        position: 2,
      });
      assert.equal(payerDeparture.playerBill, 100);
      const afterPayer = (
        await db().query("SELECT * FROM sessions WHERE id=$1", [manualId])
      ).rows[0];
      assert.equal(afterPayer.settlement, "split");
      assert.equal(afterPayer.payer, null);
      await assert.rejects(
        act({ type: "undo_frame", sessionId: manualId, revision: 4 }),
        /already included/i,
      );
      await act({
        type: "frame",
        sessionId: manualId,
        revision: 4,
        loser: null,
      });
      // Undo a newly added frame remains available after the checkpoint.
      await act({ type: "undo_frame", sessionId: manualId, revision: 5 });
      await act({ type: "frame", sessionId: manualId, revision: 6, loser: 1 });
      const lastDeparture = await runAction({
        id: randomUUID(),
        type: "leave",
        sessionId: manualId,
        revision: 7,
        position: 1,
      });
      assert.equal(lastDeparture.playerBill, 100);
      const manualFinal = (
        await db().query("SELECT * FROM sessions WHERE id=$1", [manualId])
      ).rows[0];
      assert.equal(manualFinal.status, "billed");
      assert.equal(manualFinal.total, 200);
      assert.deepEqual(
        (
          await db().query(
            "SELECT amount FROM allocations WHERE session_id=$1 ORDER BY amount",
            [manualId],
          )
        ).rows.map((r) => r.amount),
        [0, 100, 100],
      );
      const zero = await act({
        ...start,
        players: [{ name: "Zero frame A" }, { name: "Zero frame B" }],
      });
      await act({ type: "stop", sessionId: zero.sessionId, revision: 0 });
      assert.equal(
        (
          await db().query("SELECT total FROM sessions WHERE id=$1", [
            zero.sessionId,
          ])
        ).rows[0].total,
        0,
      );
      // Migration can be reapplied without altering checkpoints or collected bills.
      await db().query(await readFile("scripts/schema.sql", "utf8"));
    } finally {
      await db().end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

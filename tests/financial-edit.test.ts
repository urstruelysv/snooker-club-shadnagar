import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { runAction } from "../lib/actions";
import { db } from "../lib/db";
import {
  snapshot,
  indiaMonth,
  customerHistory,
  tableHistory,
} from "../lib/read";

test(
  "audited edits and deletes replay receipts without losing named credit or collections",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.hostname = url.hostname.replace("-pooler", "");
    const admin = new pg.Pool({ connectionString: url.toString(), max: 1 }),
      schema = "edit_verify_" + Date.now();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set("options", `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    const act = (a: Record<string, unknown>, id = randomUUID()) =>
      runAction({ id, ...a });
    const state = () => snapshot(true, indiaMonth());
    try {
      await db().query(await readFile("scripts/schema.sql", "utf8"));
      const customer = String(
        (await act({ type: "customer", name: "Edit owner" })).customerId,
      );
      const charge = randomUUID(),
        receipt = randomUUID();
      await act(
        { type: "khata", customerId: customer, direction: "bill", amount: 100 },
        charge,
      );
      await act(
        {
          type: "khata",
          customerId: customer,
          direction: "received",
          amount: 150,
          method: "cash",
        },
        receipt,
      );
      await act({
        type: "financial_edit",
        recordId: receipt,
        revision: 0,
        amount: 60,
        note: "Correct receipt",
      });
      let s = await state();
      assert.equal(s.customers!.find((x) => x.id === customer).pending, 40);
      assert.equal(s.summary!.collected, 60);
      assert.equal(s.summary!.cash, 0);
      assert.equal(s.summary!.unspecified, 60);
      await assert.rejects(
        act({ type: "financial_delete", recordId: receipt, revision: 0 }),
        /changed/i,
      );
      const deletion = randomUUID();
      await act(
        { type: "financial_delete", recordId: charge, revision: 0 },
        deletion,
      );
      await act(
        { type: "financial_delete", recordId: charge, revision: 0 },
        deletion,
      );
      s = await state();
      assert.equal(s.customers!.find((x) => x.id === customer).pending, -60);
      assert.equal(s.summary!.sales, 0);
      const h = await customerHistory(customer, indiaMonth(), 100);
      assert.ok(
        h.entries.some(
          (x) => x.recordId === receipt && x.recordRevision === 1 && x.editable,
        ),
      );
      assert.equal(
        (
          await db().query(
            "SELECT count(*)::int AS n FROM financial_record_versions WHERE record_id=$1",
            [receipt],
          )
        ).rows[0].n,
        2,
      );
      await act({
        type: "customer_archive",
        customerId: customer,
        archived: true,
      });
      assert.equal(
        (await state()).customers!.find((x) => x.id === customer).archived,
        true,
      );
      await assert.rejects(
        act({
          type: "start",
          tableId: 1,
          billing: "frame",
          rate: 100,
          players: [{ customerId: customer, name: "Edit owner" }],
        }),
        /archived|deleted|restore/i,
      );
      await act({
        type: "customer_archive",
        customerId: customer,
        archived: false,
      });

      const game = String(
        (
          await act({
            type: "start",
            tableId: 1,
            billing: "frame",
            rate: 100,
            players: [{ name: "Payer A" }, { name: "Payer B" }],
          })
        ).sessionId,
      );
      const extra = randomUUID();
      await act(
        {
          type: "khata",
          tableId: 1,
          sessionId: game,
          revision: 0,
          direction: "bill",
          amount: 20,
        },
        extra,
      );
      await act({
        type: "financial_edit",
        recordId: extra,
        revision: 0,
        amount: 30,
        note: "Snacks",
      });
      assert.equal((await state()).tables[0].session.extras, 30);
      await act({ type: "financial_delete", recordId: extra, revision: 1 });
      await act({ type: "frame", sessionId: game, revision: 3, loser: null });
      await act({ type: "stop", sessionId: game, revision: 4 });
      const payment = randomUUID();
      await act(
        { type: "pay_bill", sessionId: game, amount: 100, method: "upi" },
        payment,
      );
      const original = (await state()).bills!.find((x) => x.id === game);
      const ownerIds = original.allocations.map(
        (x: { customer_id: string }) => x.customer_id,
      );
      await act({
        type: "game_edit",
        sessionId: game,
        revision: 5,
        total: 200,
      });
      s = await state();
      assert.equal(s.bills!.find((x) => x.id === game).total, 200);
      assert.equal(s.bills!.find((x) => x.id === game).paid, 100);
      assert.deepEqual(
        ownerIds.map(
          (id: string) => s.customers!.find((x) => x.id === id).pending,
        ),
        [50, 50],
      );
      await act({
        type: "game_delete",
        sessionId: game,
        revision: 6,
        reason: "Duplicate game",
      });
      s = await state();
      assert.equal(s.bills!.find((x) => x.id === game).status, "cancelled");
      assert.deepEqual(
        ownerIds.map(
          (id: string) => s.customers!.find((x) => x.id === id).pending,
        ),
        [-50, -50],
      );
      assert.equal(s.summary!.collected, 160);
      await act({ type: "financial_delete", recordId: payment, revision: 0 });
      assert.deepEqual(
        ownerIds.map(
          (id: string) => s.customers!.find((x) => x.id === id).pending,
        ),
        [-50, -50],
      );
      s = await state();
      assert.deepEqual(
        ownerIds.map(
          (id: string) => s.customers!.find((x) => x.id === id).pending,
        ),
        [0, 0],
      );
      assert.equal(s.summary!.collected, 60);
      const tableCharge = randomUUID(),
        tableReceipt = randomUUID();
      await act(
        {
          type: "khata",
          tableId: 2,
          sessionId: null,
          direction: "bill",
          amount: 100,
        },
        tableCharge,
      );
      await act(
        {
          type: "khata",
          tableId: 2,
          sessionId: null,
          direction: "received",
          amount: 125,
        },
        tableReceipt,
      );
      await act({
        type: "financial_edit",
        recordId: tableReceipt,
        revision: 0,
        amount: 80,
      });
      assert.equal((await state()).tables[1].balance, 20);
      assert.ok(
        (await tableHistory(2, indiaMonth(), 100)).entries.some(
          (x) => x.recordId === tableReceipt,
        ),
      );
      await act({
        type: "financial_delete",
        recordId: tableCharge,
        revision: 0,
      });
      assert.equal((await state()).tables[1].balance, -80);
      await db().query(await readFile("scripts/schema.sql", "utf8"));
      assert.equal((await state()).tables[1].balance, -80);
      const over = (
        await db().query(
          `SELECT count(*)::int AS n FROM khata_entries e WHERE NOT e.voided AND COALESCE((SELECT sum(amount) FROM khata_applications a WHERE (e.amount>0 AND a.debit_id=e.id) OR (e.amount<0 AND a.credit_id=e.id)),0)>abs(e.amount)`,
        )
      ).rows[0].n;
      assert.equal(over, 0);
    } finally {
      await db().end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { runAction } from "../lib/actions";
import { db } from "../lib/db";
import { snapshot, customerHistory, indiaMonth } from "../lib/read";

// Catch missing advance settlement, cash fabricated by corrections, and lost anonymous bills.
test(
  "flexible khata conserves debts, receipts and credits in isolated Postgres",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.hostname = url.hostname.replace("-pooler", "");
    const admin = new pg.Pool({ connectionString: url.toString(), max: 1 });
    const schema = "khata_verify_" + Date.now();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set("options", `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    const act = (a: Record<string, unknown>, id = randomUUID()) =>
      runAction({ id, ...a });
    const state = () => snapshot(true, indiaMonth());
    try {
      const migration = await readFile("scripts/schema.sql", "utf8");
      await db().query(migration);
      const customer = String(
        (await act({ type: "customer", name: "Khata A" })).customerId,
      );
      const bill = {
        type: "khata",
        customerId: customer,
        direction: "bill",
        amount: 100,
      };
      const request = randomUUID();
      await act(bill, request);
      await act(bill, request);
      await act({
        type: "khata",
        customerId: customer,
        direction: "received",
        amount: 40,
      });
      assert.equal(
        (await state()).customers!.find((x) => x.id === customer).pending,
        60,
      );
      await act({
        type: "khata",
        customerId: customer,
        direction: "received",
        amount: 90,
        method: "upi",
      });
      let s = await state();
      assert.equal(s.customers!.find((x) => x.id === customer).pending, -30);
      assert.equal(s.summary!.collected, 130);
      assert.equal(s.summary!.unspecified, 40);
      assert.equal(s.summary!.cash, 0);
      await act({ ...bill, amount: 50 });
      await act({
        type: "adjustment",
        customerId: customer,
        direction: "subtract",
        amount: 20,
        reason: "Discount",
      });
      s = await state();
      assert.equal(s.customers!.find((x) => x.id === customer).pending, 0);
      assert.equal(s.summary!.collected, 130);
      assert.equal(s.summary!.sales, 150);
      const history = await customerHistory(customer, indiaMonth(), 100);
      assert.equal(history.entryCount, 5);
      assert.equal(history.entries[0].balance, 0);
      assert.equal(
        history.entries.filter((x) => x.kind === "receipt").length,
        2,
      );
      await assert.rejects(act({ ...bill, tableId: 1 }), /one|either|target/i);

      const anonymous = String(
        (
          await act({
            type: "start",
            tableId: 1,
            billing: "frame",
            rate: 100,
            players: [],
          })
        ).sessionId,
      );
      await act({
        type: "frame",
        sessionId: anonymous,
        revision: 0,
        loser: null,
      });
      await act({
        type: "khata",
        tableId: 1,
        direction: "bill",
        amount: 25,
        note: "Tea",
      });
      assert.equal((await state()).tables[0].session.extras, 25);
      await assert.rejects(
        act({ type: "stop", sessionId: anonymous, revision: 1 }),
        /changed/i,
      );
      await act({ type: "stop", sessionId: anonymous, revision: 2 });
      s = await state();
      assert.equal(s.bills!.find((x) => x.id === anonymous).total, 125);
      assert.equal(s.tables[0].balance, 125);
      await act({ type: "pay_bill", sessionId: anonymous, amount: 50 });
      assert.equal(
        (await state()).bills!.find((x) => x.id === anonymous).paid,
        50,
      );
      await act({
        type: "khata",
        tableId: 1,
        sessionId: null,
        direction: "received",
        amount: 100,
      });
      assert.equal((await state()).tables[0].balance, -25);

      const named = String(
        (
          await act({
            type: "start",
            tableId: 1,
            billing: "frame",
            rate: 100,
            players: [
              { customerId: customer, name: "Khata A" },
              { name: "Khata B" },
            ],
          })
        ).sessionId,
      );
      await act({ type: "khata", tableId: 1, direction: "bill", amount: 11 });
      await act({ type: "frame", sessionId: named, revision: 1, loser: null });
      const departure = await act({
        type: "leave",
        sessionId: named,
        revision: 2,
        position: 0,
      });
      assert.equal(departure.playerBill, 56);
      await act({ type: "khata", tableId: 1, direction: "bill", amount: 9 });
      await act({ type: "stop", sessionId: named, revision: 4 });
      s = await state();
      const namedBill = s.bills!.find((x) => x.id === named);
      assert.equal(namedBill.total, 120);
      assert.equal(namedBill.paid, 25);
      assert.equal(s.tables[0].balance, 95);
      assert.equal(s.tables[0].account_balance, 0);
      assert.equal(
        namedBill.allocations.reduce(
          (n: number, a: { amount: number }) => n + a.amount,
          0,
        ),
        120,
      );
      assert.equal(
        namedBill.allocations.find(
          (a: { customer_id: string }) => a.customer_id === customer,
        ).amount,
        56,
      );
      await act({
        type: "khata",
        tableId: 1,
        direction: "received",
        amount: 95,
        method: "cash",
      });
      assert.equal(
        (await state()).bills!.find((x) => x.id === named).paid,
        120,
      );
      // Table credit cannot consume an unrelated customer's debt on another table.
      await Promise.all([
        act({ ...bill, amount: 10 }),
        act({ ...bill, amount: 20 }),
      ]);
      assert.equal(
        (await state()).customers!.find((x) => x.id === customer).pending,
        30,
      );
      await Promise.all([
        act({
          type: "khata",
          customerId: customer,
          direction: "received",
          amount: 20,
        }),
        act({
          type: "khata",
          customerId: customer,
          direction: "received",
          amount: 25,
        }),
      ]);
      assert.equal(
        (await state()).customers!.find((x) => x.id === customer).pending,
        -15,
      );
      await act({
        type: "khata",
        tableId: 3,
        sessionId: null,
        direction: "bill",
        amount: 30,
      });
      await act({
        type: "khata",
        tableId: 3,
        sessionId: null,
        direction: "received",
        amount: 45,
      });
      assert.equal((await state()).tables[2].balance, -15);
      const overapplied = (
        await db().query(`SELECT count(*)::int AS n FROM khata_entries e WHERE
      COALESCE((SELECT sum(a.amount) FROM khata_applications a WHERE (e.amount>0 AND a.debit_id=e.id) OR (e.amount<0 AND a.credit_id=e.id)),0)>abs(e.amount)`)
      ).rows[0].n;
      assert.equal(overapplied, 0);
      const ownCredit = String(
        (await act({ type: "customer", name: "Credit owner" })).customerId,
      );
      await act({
        type: "khata",
        customerId: ownCredit,
        direction: "received",
        amount: 150,
      });
      const separate = String(
        (
          await act({
            type: "start",
            tableId: 2,
            billing: "frame",
            rate: 200,
            players: [
              { customerId: ownCredit, name: "Credit owner" },
              { name: "Other debtor" },
            ],
          })
        ).sessionId,
      );
      await act({
        type: "frame",
        sessionId: separate,
        revision: 0,
        loser: null,
      });
      await act({ type: "stop", sessionId: separate, revision: 1 });
      s = await state();
      assert.equal(s.customers!.find((x) => x.id === ownCredit).pending, -50);
      assert.equal(
        s.customers!.find((x) => x.name === "Other debtor").pending,
        100,
      );
      assert.equal(s.bills!.find((x) => x.id === separate).paid, 100);
      assert.equal(s.tables[1].balance, 100);
      await act({
        type: "settings",
        name: "Club",
        address: "",
        logoUrl: "/logo.png",
      });
      const before = (await state()).summary;
      await db().query(migration);
      await db().query(migration);
      assert.deepEqual((await state()).summary, before);
      assert.equal(
        JSON.stringify(await snapshot(false, indiaMonth())).includes("Khata A"),
        false,
      );
    } finally {
      await db().end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

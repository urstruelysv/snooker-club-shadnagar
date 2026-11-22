import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { db } from "../lib/db";
import { snapshot, customerHistory } from "../lib/read";

test(
  "legacy backfill and rolling-deploy writes preserve dates and bounded settlements",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.hostname = url.hostname.replace("-pooler", "");
    const admin = new pg.Pool({ connectionString: url.toString(), max: 1 });
    const schema = "ledger_migration_" + Date.now();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set("options", `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.toString();
    try {
      const migration = await readFile("scripts/schema.sql", "utf8");
      await db().query(migration.split("-- Append-only money journal.")[0]);
      const customer = randomUUID(),
        session = randomUUID(),
        allocation = randomUUID(),
        anonymous = randomUUID();
      const payment = randomUUID(),
        adjustment = randomUUID();
      await db().query(
        `INSERT INTO customers(id,name) VALUES($1,'Original person')`,
        [customer],
      );
      await db().query(
        `INSERT INTO sessions(id,table_id,table_name,billing,rate,started_at,ended_at,status,total)
      VALUES($1,1,'Historical table','frame',100,'2026-09-30T17:00Z','2026-09-30T18:29:59Z','billed',100),
      ($2,2,'Anonymous legacy','frame',75,'2026-09-30T17:00Z','2026-09-30T18:29:59Z','billed',75)`,
        [session, anonymous],
      );
      await db().query(
        `INSERT INTO session_players(session_id,customer_id,name,position) VALUES($1,$2,'Original person',0)`,
        [session, customer],
      );
      await db().query(
        `INSERT INTO allocations(id,session_id,customer_id,player_name,amount,created_at) VALUES($1,$2,$3,'Original person',100,'2026-09-30T18:29:59Z')`,
        [allocation, session, customer],
      );
      await db().query(
        `INSERT INTO payments(id,allocation_id,amount,method,request_id,created_at) VALUES($1,$2,40,'cash',$3,'2026-09-30T18:30:00Z')`,
        [payment, allocation, randomUUID()],
      );
      await db().query(
        `INSERT INTO customer_adjustments(id,customer_id,amount,reason,created_at) VALUES($1,$2,-20,'Historical discount','2026-10-01T01:00Z')`,
        [adjustment, customer],
      );
      const sources = (
        await db().query(
          `SELECT (SELECT row_to_json(p) FROM payments p WHERE id=$1) AS payment,(SELECT row_to_json(a) FROM customer_adjustments a WHERE id=$2) AS adjustment`,
          [payment, adjustment],
        )
      ).rows[0];
      await db().query(migration);
      let october = await snapshot(true, "2026-10");
      assert.equal(october.summary!.collected, 40);
      assert.equal(october.summary!.pending, 115);
      assert.equal(october.tables[1].balance, 75);
      const september = await snapshot(true, "2026-09");
      assert.equal(september.summary!.sales, 175);
      assert.equal(september.bills!.find((x) => x.id === session).paid, 60);
      assert.equal(
        september.bills!.find((x) => x.id === session).collected,
        40,
      );
      const history = await customerHistory(customer, "2026-10", 20);
      assert.equal(history.openingBalance, 100);
      assert.equal(history.entryCount, 2);
      assert.equal(history.entries[0].balance, 40);
      // The old release writes after backfill, without calling new ledger helpers.
      await db().query(
        `INSERT INTO payments(allocation_id,amount,method,request_id,created_at) VALUES($1,50,'upi',$2,'2026-10-02T00:00Z')`,
        [allocation, randomUUID()],
      );
      october = await snapshot(true, "2026-10");
      assert.equal(october.summary!.collected, 90);
      assert.equal(october.summary!.credit, 10);
      assert.equal(october.summary!.pending, 75);
      const settled = (
        await db().query("SELECT * FROM khata_settled WHERE allocation_id=$1", [
          allocation,
        ])
      ).rows[0];
      assert.equal(settled.paid, 100);
      assert.equal(settled.collected, 80);
      // Fully discounted bill then an old-code receipt: all money is advance,
      // never a second settlement of the same bill.
      const second = randomUUID(),
        secondAllocation = randomUUID();
      await db().query(
        `INSERT INTO sessions(id,table_id,table_name,billing,rate,started_at) VALUES($1,1,'Late game','frame',100,'2026-10-03T00:00Z')`,
        [second],
      );
      await db().query(
        `INSERT INTO allocations(id,session_id,customer_id,player_name,amount) VALUES($1,$2,$3,'Original person',100)`,
        [secondAllocation, second, customer],
      );
      await db().query(
        `INSERT INTO customer_adjustments(customer_id,amount,reason) VALUES($1,-100,'Waived')`,
        [customer],
      );
      await db().query(
        `INSERT INTO payments(allocation_id,amount,method,request_id) VALUES($1,100,'cash',$2)`,
        [secondAllocation, randomUUID()],
      );
      assert.equal(
        (
          await db().query(
            "SELECT paid FROM khata_settled WHERE allocation_id=$1",
            [secondAllocation],
          )
        ).rows[0].paid,
        100,
      );
      const before = (
        await db().query(
          "SELECT sum(amount)::int AS balance FROM khata_entries WHERE customer_id=$1",
          [customer],
        )
      ).rows[0].balance;
      assert.equal(before, -110);
      await db().query(migration);
      await db().query(migration);
      assert.equal(
        (
          await db().query(
            "SELECT paid FROM khata_settled WHERE allocation_id=$1",
            [secondAllocation],
          )
        ).rows[0].paid,
        100,
      );
      assert.equal(
        (
          await db().query(
            "SELECT sum(amount)::int AS balance FROM khata_entries WHERE customer_id=$1",
            [customer],
          )
        ).rows[0].balance,
        before,
      );
      assert.deepEqual(
        (
          await db().query(
            `SELECT (SELECT row_to_json(p) FROM payments p WHERE id=$1) AS payment,(SELECT row_to_json(a) FROM customer_adjustments a WHERE id=$2) AS adjustment`,
            [payment, adjustment],
          )
        ).rows[0],
        sources,
      );
      // Anonymous bills finalised by the old release are mirrored as well.
      await db().query(
        `UPDATE sessions SET status='billed',total=100,ended_at='2026-10-03T01:00Z' WHERE id=$1`,
        [second],
      );
      const third = randomUUID();
      await db().query(
        `INSERT INTO sessions(id,table_id,table_name,billing,rate,started_at,ended_at,status,total) VALUES($1,3,'Late unnamed','frame',30,'2026-10-04T00:00Z','2026-10-04T01:00Z','billed',30)`,
        [third],
      );
      assert.equal((await snapshot(true, "2026-10")).tables[2].balance, 30);
    } finally {
      await db().end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

import { createHash } from "node:crypto";
import { z } from "zod";
import { transaction, ClubError } from "./db";
import { timeTotal, splitTotal } from "./billing";
import {
  addEntry,
  receive,
  reconcileAccount,
  recordSessionDebts,
  useTableCredit,
} from "./ledger";
import { registerRecord, changeRecord, changeGame } from "./records";
const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(80);
const amount = z.number().int().min(1).max(100000);
const revision = z.number().int().nonnegative();
const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("financial_edit"),
    recordId: uuid,
    revision,
    amount: z.number().int().min(1).max(10000000),
    note: z.string().trim().max(300).optional().default(""),
    method: z.enum(["cash", "upi"]).optional(),
  }),
  z.object({ type: z.literal("financial_delete"), recordId: uuid, revision }),
  z.object({
    type: z.literal("customer_archive"),
    customerId: uuid,
    archived: z.boolean(),
  }),
  z.object({
    type: z.literal("game_edit"),
    sessionId: uuid,
    revision,
    total: z.number().int().min(0).max(100000000),
  }),
  z.object({
    type: z.literal("game_delete"),
    sessionId: uuid,
    revision,
    reason: z.string().trim().max(80).optional(),
  }),
  z.object({
    type: z.literal("khata"),
    customerId: uuid.optional(),
    tableId: z.number().int().min(1).max(3).optional(),
    direction: z.enum(["received", "bill"]),
    amount: z.number().int().min(1).max(10000000),
    note: z.string().trim().max(300).optional().default(""),
    method: z.enum(["cash", "upi"]).optional(),
    sessionId: uuid.nullable().optional(),
    revision: revision.optional(),
  }),
  z.object({
    type: z.literal("start"),
    tableId: z.number().int().min(1).max(3),
    billing: z.enum(["time", "frame"]),
    rate: amount,
    players: z
      .array(z.object({ customerId: uuid.optional(), name: text }))
      .min(0)
      .max(4),
  }),
  z.object({
    type: z.literal("frame"),
    sessionId: uuid,
    revision,
    loser: z.number().int().min(0).max(3).nullable(),
  }),
  z.object({ type: z.literal("undo_frame"), sessionId: uuid, revision }),
  z.object({
    type: z.literal("settlement"),
    sessionId: uuid,
    revision,
    settlement: z.enum(["split", "ltp"]),
    payer: z.number().int().min(0).max(3).nullable(),
  }),
  z.object({ type: z.literal("stop"), sessionId: uuid, revision }),
  z.object({
    type: z.literal("leave"),
    sessionId: uuid,
    revision,
    position: z.number().int().min(0).max(3),
  }),
  z.object({
    type: z.literal("cancel"),
    sessionId: uuid,
    revision,
    reason: text,
  }),
  z.object({
    type: z.literal("customer"),
    customerId: uuid.optional(),
    name: text,
    phone: z
      .string()
      .trim()
      .max(20)
      .regex(/^[+\d\s()-]*$/)
      .optional()
      .default(""),
  }),
  z.object({
    type: z.literal("collect"),
    customerId: uuid,
    amount: z.number().int().min(1).max(10000000),
    method: z.enum(["cash", "upi"]),
  }),
  z.object({
    type: z.literal("adjustment"),
    customerId: uuid,
    amount: z.number().int().min(1).max(10000000),
    direction: z.enum(["add", "subtract"]),
    reason: text,
  }),
  z.object({
    type: z.literal("pay_bill"),
    sessionId: uuid,
    amount: z.number().int().min(1).max(10000000).optional(),
    method: z.enum(["cash", "upi"]).optional(),
    note: z.string().trim().max(300).optional().default(""),
  }),
  z.object({
    type: z.literal("table"),
    tableId: z.number().int().min(1).max(3),
    name: z.string().trim().min(1).max(60),
    hourlyRate: amount,
    frameRate: amount,
  }),
  z.object({
    type: z.literal("settings"),
    name: text,
    address: z.string().trim().max(300),
    logoUrl: z
      .string()
      .max(300000)
      .refine(
        (s) =>
          !s ||
          s === "/logo.png" ||
          /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s),
        "Use a PNG, JPG or WebP logo",
      ),
  }),
]);
export async function runAction(
  input: unknown,
): Promise<Record<string, unknown>> {
  const idResult = z.object({ id: uuid }).safeParse(input);
  const parsed = actionSchema.safeParse(input);
  if (!idResult.success || !parsed.success)
    throw new ClubError(
      parsed.success
        ? "A valid request ID is required"
        : (parsed.error.issues[0]?.message ?? "Check your inputs"),
    );
  const id = idResult.data.id;
  const a = parsed.data;
  if (a.type === "khata" && Boolean(a.customerId) === Boolean(a.tableId))
    throw new ClubError("Choose exactly one customer or table target");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(a))
    .digest("hex");
  return transaction(async (c) => {
    // Three-table desk: serializing mutations keeps collection and split updates atomic.
    await c.query("SELECT pg_advisory_xact_lock(1470316)");
    const previous = (await c.query("SELECT * FROM requests WHERE id=$1", [id]))
      .rows[0];
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new ClubError(
          "This request was already used for another action",
          409,
        );
      return previous.result;
    }
    await c.query("INSERT INTO requests(id,fingerprint) VALUES($1,$2)", [
      id,
      fingerprint,
    ]);
    let result: Record<string, unknown> = { ok: true };
    if (a.type === "financial_edit" || a.type === "financial_delete") {
      await changeRecord(c, a, a.type === "financial_delete");
    } else if (a.type === "game_edit" || a.type === "game_delete") {
      await changeGame(c, a, a.type === "game_delete");
    } else if (a.type === "customer_archive") {
      const customer = await c.query(
        "UPDATE customers SET archived=$2 WHERE id=$1 RETURNING id",
        [a.customerId, a.archived],
      );
      if (!customer.rowCount) throw new ClubError("Customer no longer exists");
    } else if (a.type === "start") {
      const table = (
        await c.query("SELECT * FROM club_tables WHERE id=$1 FOR UPDATE", [
          a.tableId,
        ])
      ).rows[0];
      if (
        (
          await c.query(
            "SELECT 1 FROM sessions WHERE table_id=$1 AND status='running'",
            [a.tableId],
          )
        ).rowCount
      )
        throw new ClubError(
          "This table has already started. Refresh and check.",
          409,
        );
      const players: { id: string; name: string }[] = [];
      for (const p of a.players) {
        let customer;
        if (p.customerId) {
          customer = (
            await c.query("SELECT * FROM customers WHERE id=$1", [p.customerId])
          ).rows[0];
          if (!customer) throw new ClubError("Customer no longer exists");
          if (customer.archived)
            throw new ClubError(
              "This person is deleted. Restore the profile first.",
            );
        } else {
          const matches = (
            await c.query(
              "SELECT * FROM customers WHERE lower(name)=lower($1)",
              [p.name],
            )
          ).rows;
          if (matches.length)
            throw new ClubError(
              "Choose the existing profile for " +
                p.name +
                " to avoid duplicate credit",
            );
          customer = (
            await c.query(
              "INSERT INTO customers(name) VALUES($1) RETURNING *",
              [p.name],
            )
          ).rows[0];
        }
        if (players.some((x) => x.id === customer.id))
          throw new ClubError("Each player must have a different profile");
        players.push({ id: customer.id, name: customer.name });
      }
      const session = (
        await c.query(
          "INSERT INTO sessions(table_id,table_name,billing,rate) VALUES($1,$2,$3,$4) RETURNING id",
          [a.tableId, table.name, a.billing, a.rate],
        )
      ).rows[0];
      for (const [position, p] of players.entries())
        await c.query(
          "INSERT INTO session_players(session_id,customer_id,name,position) VALUES($1,$2,$3,$4)",
          [session.id, p.id, p.name, position],
        );
      result = { ok: true, sessionId: session.id };
    } else if (
      ["frame", "undo_frame", "settlement", "stop", "leave", "cancel"].includes(
        a.type,
      )
    ) {
      if (!("sessionId" in a) || !("revision" in a))
        throw new ClubError("Invalid session");
      const s = (
        await c.query("SELECT * FROM sessions WHERE id=$1 FOR UPDATE", [
          a.sessionId,
        ])
      ).rows[0];
      if (!s || s.status !== "running" || s.revision !== a.revision)
        throw new ClubError(
          "This session changed on another device. Refresh and check.",
          409,
        );
      const players = (
        await c.query(
          "SELECT * FROM session_players WHERE session_id=$1 ORDER BY position",
          [s.id],
        )
      ).rows;
      const active = players.filter((p) => p.left_at === null);
      if (a.type === "frame") {
        if (a.loser !== null && !active.some((p) => p.position === a.loser))
          throw new ClubError("Choose a player from this table");
        await c.query("INSERT INTO frames(session_id,loser) VALUES($1,$2)", [
          s.id,
          a.loser,
        ]);
      } else if (a.type === "undo_frame") {
        const f = (
          await c.query(
            "SELECT id FROM frames WHERE session_id=$1 AND NOT voided ORDER BY created_at DESC,id DESC LIMIT 1",
            [s.id],
          )
        ).rows[0];
        if (!f) throw new ClubError("No frame to undo");
        const count = Number(
          (
            await c.query(
              "SELECT count(*)::int AS n FROM frames WHERE session_id=$1 AND NOT voided",
              [s.id],
            )
          ).rows[0].n,
        );
        if (
          s.billing === "frame" &&
          (count - 1) * s.rate < s.accrued_total - s.accrued_extras
        )
          throw new ClubError(
            "This frame is already included in a departing player's bill",
          );
        await c.query("UPDATE frames SET voided=true WHERE id=$1", [f.id]);
      } else if (a.type === "settlement") {
        if (
          a.settlement === "ltp" &&
          (a.payer === null || !active.some((p) => p.position === a.payer))
        )
          throw new ClubError("Select the player who pays");
        await c.query(
          "UPDATE sessions SET settlement=$2,payer=$3 WHERE id=$1",
          [s.id, a.settlement, a.settlement === "ltp" ? a.payer : null],
        );
      } else if (a.type === "stop" || a.type === "leave") {
        const departing =
          a.type === "leave"
            ? active.find((p) => p.position === a.position)
            : undefined;
        if (a.type === "leave" && !departing)
          throw new ClubError(
            "This player has already left. Refresh and check.",
            409,
          );
        const frames = Number(
          (
            await c.query(
              "SELECT count(*)::int AS n FROM frames WHERE session_id=$1 AND NOT voided",
              [s.id],
            )
          ).rows[0].n,
        );
        const timing = (
          await c.query(
            "SELECT ended_at,EXTRACT(EPOCH FROM (ended_at-$1::timestamptz)) AS seconds FROM (SELECT clock_timestamp() AS ended_at) t",
            [s.started_at],
          )
        ).rows[0];
        const extraTotal = Number(
          (
            await c.query(
              "SELECT COALESCE(sum(amount),0)::int AS total FROM session_extras WHERE session_id=$1 AND NOT voided",
              [s.id],
            )
          ).rows[0].total,
        );
        const total =
          extraTotal +
          (s.billing === "frame"
            ? frames * s.rate
            : timeTotal(Math.max(0, Number(timing.seconds)), s.rate));
        if (total > 100000000)
          throw new ClubError(
            "This bill is too large. Review the session before stopping",
          );
        const delta = total - s.accrued_total;
        if (delta < 0)
          throw new ClubError("The bill cannot decrease after a player leaves");
        const shares =
          active.length === 0
            ? []
            : s.settlement === "split"
              ? splitTotal(delta, active.length)
              : active.map((p) => (p.position === s.payer ? delta : 0));
        if (active.length > 0 && shares.reduce((n, v) => n + v, 0) !== delta)
          throw new ClubError("Select the player who pays");
        for (const [i, p] of active.entries()) {
          p.accrued_amount += shares[i];
          await c.query(
            "UPDATE session_players SET accrued_amount=$2 WHERE id=$1",
            [p.id, p.accrued_amount],
          );
          if (a.type === "stop" || p.id === departing?.id)
            await c.query(
              "INSERT INTO allocations(session_id,customer_id,player_name,amount) VALUES($1,$2,$3,$4)",
              [s.id, p.customer_id, p.name, p.accrued_amount],
            );
        }
        await c.query(
          "UPDATE sessions SET accrued_total=$2,accrued_extras=$3 WHERE id=$1",
          [s.id, total, extraTotal],
        );
        if (departing) {
          await c.query("UPDATE session_players SET left_at=$2 WHERE id=$1", [
            departing.id,
            timing.ended_at,
          ]);
          if (s.payer === departing.position)
            await c.query(
              "UPDATE sessions SET settlement='split',payer=NULL WHERE id=$1",
              [s.id],
            );
          result = {
            ok: true,
            sessionId: s.id,
            playerName: departing.name,
            playerBill: departing.accrued_amount,
          };
        }
        if (a.type === "stop" || active.length === 1) {
          await c.query(
            "UPDATE sessions SET status='billed',ended_at=$2,total=$3 WHERE id=$1",
            [s.id, timing.ended_at, total],
          );
          if (a.type === "stop") result = { ok: true, sessionId: s.id, total };
        }
        await recordSessionDebts(c, s.id);
      } else if (a.type === "cancel") {
        if (players.some((p) => p.left_at !== null))
          throw new ClubError(
            "A player has already been billed. Finish the remaining game instead.",
          );
        await c.query(
          "UPDATE sessions SET status='cancelled',ended_at=clock_timestamp(),cancel_reason=$2,total=0 WHERE id=$1",
          [s.id, a.reason],
        );
      }
      await c.query("UPDATE sessions SET revision=revision+1 WHERE id=$1", [
        s.id,
      ]);
    } else if (a.type === "customer") {
      const cleanPhone = (a.phone ?? "").replace(/[\s()-]/g, "");
      if (a.customerId) {
        const updated = await c.query(
          "UPDATE customers SET name=$2,phone=$3 WHERE id=$1 RETURNING id",
          [a.customerId, a.name, cleanPhone],
        );
        if (!updated.rowCount) throw new ClubError("Customer no longer exists");
        result = { ok: true, customerId: a.customerId };
      } else {
        result = {
          ok: true,
          customerId: (
            await c.query(
              "INSERT INTO customers(name,phone) VALUES($1,$2) RETURNING id",
              [a.name, cleanPhone],
            )
          ).rows[0].id,
        };
      }
    } else if (a.type === "khata") {
      let session;
      if (a.tableId) {
        if (
          !(
            await c.query("SELECT id FROM club_tables WHERE id=$1", [a.tableId])
          ).rowCount
        )
          throw new ClubError("Table no longer exists");
        session = (
          await c.query(
            "SELECT * FROM sessions WHERE table_id=$1 AND status='running'",
            [a.tableId],
          )
        ).rows[0];
        if (
          a.sessionId !== undefined &&
          (a.sessionId ?? null) !== (session?.id ?? null)
        )
          throw new ClubError("This table changed. Refresh and check.", 409);
        if (a.revision !== undefined && session?.revision !== a.revision)
          throw new ClubError("This session changed. Refresh and check.", 409);
      } else if (
        !(await c.query("SELECT id FROM customers WHERE id=$1", [a.customerId]))
          .rowCount
      )
        throw new ClubError("Customer no longer exists");
      if (a.direction === "received") {
        result = {
          ok: true,
          received: await receive(
            c,
            { customerId: a.customerId, tableId: a.tableId },
            a.amount,
            a.method,
            a.note,
            id,
          ),
        };
      } else if (session) {
        const total = (
          await c.query(
            "SELECT COALESCE(sum(amount),0)::int AS total FROM session_extras WHERE session_id=$1 AND NOT voided",
            [session.id],
          )
        ).rows[0].total;
        if (total + a.amount > 100000000)
          throw new ClubError("This bill is too large");
        await c.query(
          "INSERT INTO session_extras(session_id,amount,note,request_id) VALUES($1,$2,$3,$4)",
          [session.id, a.amount, a.note, id],
        );
        await c.query("UPDATE sessions SET revision=revision+1 WHERE id=$1", [
          session.id,
        ]);
      } else {
        await addEntry(c, {
          customerId: a.customerId,
          tableId: a.tableId,
          kind: "charge",
          amount: a.amount,
          note: a.note,
          requestId: id,
        });
        if (a.customerId) await reconcileAccount(c, a.customerId);
        else await useTableCredit(c, a.tableId!);
      }
    } else if (a.type === "collect" || a.type === "pay_bill") {
      result = {
        ok: true,
        received: await receive(
          c,
          a.type === "collect"
            ? { customerId: a.customerId }
            : { sessionId: a.sessionId },
          a.amount,
          a.method,
          a.type === "pay_bill" ? a.note : "",
          id,
          a.type === "collect",
        ),
      };
    } else if (a.type === "adjustment") {
      const customer = (
        await c.query("SELECT * FROM customers WHERE id=$1", [a.customerId])
      ).rows[0];
      if (!customer) throw new ClubError("Customer no longer exists");
      const signedAmount = a.direction === "add" ? a.amount : -a.amount;
      const adjustment = await c.query(
        "INSERT INTO customer_adjustments(customer_id,amount,reason) VALUES($1,$2,$3) RETURNING id",
        [a.customerId, signedAmount, a.reason],
      );
      await addEntry(c, {
        sourceKey: "adjustment:" + adjustment.rows[0].id,
        customerId: a.customerId,
        kind: "correction",
        amount: signedAmount,
        note: a.reason,
        requestId: id,
      });
      await reconcileAccount(c, a.customerId);
      result = { ok: true };
    } else if (a.type === "table") {
      await c.query(
        "UPDATE club_tables SET name=$2,hourly_rate=$3,frame_rate=$4 WHERE id=$1",
        [a.tableId, a.name, a.hourlyRate, a.frameRate],
      );
    } else if (a.type === "settings") {
      await c.query(
        "UPDATE club_settings SET name=$1,address=$2,logo_url=$3 WHERE id=1",
        [a.name, a.address, a.logoUrl],
      );
    }
    if (a.type === "khata") {
      const extra = (
        await c.query(
          "SELECT session_id FROM session_extras WHERE request_id=$1",
          [id],
        )
      ).rows[0];
      await registerRecord(c, id, {
        kind: extra
          ? "extra"
          : a.direction === "received"
            ? "receipt"
            : "charge",
        customerId: a.customerId,
        tableId: a.tableId,
        sessionId: extra?.session_id,
        amount: a.amount,
        note: a.note,
        method: a.method,
      });
    } else if (a.type === "collect" || a.type === "pay_bill") {
      const tableId =
        a.type === "pay_bill"
          ? (
              await c.query("SELECT table_id FROM sessions WHERE id=$1", [
                a.sessionId,
              ])
            ).rows[0].table_id
          : undefined;
      await registerRecord(c, id, {
        kind: "receipt",
        customerId: a.type === "collect" ? a.customerId : undefined,
        tableId,
        sessionId: a.type === "pay_bill" ? a.sessionId : undefined,
        amount: Number(result.received),
        note: a.type === "pay_bill" ? a.note : "",
        method: a.method,
      });
    }
    await c.query("INSERT INTO audit(action,target,details) VALUES($1,$2,$3)", [
      a.type,
      ("sessionId" in a ? a.sessionId : null) ??
        ("customerId" in a ? a.customerId : null) ??
        ("tableId" in a ? "table:" + a.tableId : "club"),
      JSON.stringify(a),
    ]);
    await c.query("UPDATE requests SET result=$2 WHERE id=$1", [
      id,
      JSON.stringify(result),
    ]);
    return result;
  });
}

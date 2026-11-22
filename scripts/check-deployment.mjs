import { neon } from "@neondatabase/serverless";

// Read-only: migrations are applied explicitly, never by a preview build.
try {
  for (const key of ["DATABASE_URL", "STAFF_PASSWORD_HASH", "SESSION_SECRET"]) {
    if (!process.env[key]) throw new Error(`Missing ${key}`);
  }
  if (process.env.SESSION_SECRET.length < 32)
    throw new Error("SESSION_SECRET must have at least 32 characters");
  if (!/^[^:]+:[a-f\d]{128}$/i.test(process.env.STAFF_PASSWORD_HASH))
    throw new Error(
      "STAFF_PASSWORD_HASH must contain a salt and a scrypt hash",
    );

  const sql = neon(process.env.DATABASE_URL);
  // Resolve every relation used by staff reads and writes, including upgrades.
  const tables = [
    "club_settings",
    "club_tables",
    "customers",
    "sessions",
    "session_players",
    "frames",
    "allocations",
    "payments",
    "requests",
    "audit",
    "login_throttle",
    "customer_adjustments",
    "khata_entries",
    "khata_applications",
    "khata_settled",
    "session_extras",
    "financial_records",
    "financial_record_versions",
    "active_khata_entries",
  ];
  const missing = await sql`
    SELECT name FROM unnest(${tables}::text[]) AS name
    WHERE to_regclass(name) IS NULL
  `;
  if (missing.length)
    throw new Error(
      `Missing database tables: ${missing.map((r) => r.name).join(", ")}`,
    );
  await sql`
    SELECT s.accrued_total, s.accrued_extras, p.left_at, p.accrued_amount, f.voided
    FROM sessions s, session_players p, frames f LIMIT 0
  `;
  await sql`
    SELECT e.source_key, e.cash_origin, e.record_id, e.voided, a.debit_id, a.credit_id, x.note, x.voided
    FROM khata_entries e, khata_applications a, session_extras x LIMIT 0
  `;
  const [mirrors] = await sql`
    SELECT count(*)::int AS installed FROM pg_trigger
    WHERE NOT tgisinternal AND tgenabled='O' AND
      ((tgrelid='allocations'::regclass AND tgname='khata_mirror_allocation') OR
       (tgrelid='payments'::regclass AND tgname='khata_mirror_payment') OR
       (tgrelid='customer_adjustments'::regclass AND tgname='khata_mirror_adjustment') OR
       (tgrelid='sessions'::regclass AND tgname='khata_mirror_anonymous_bill'))
  `;
  if (mirrors.installed !== 4)
    throw new Error(
      "Apply the khata migration to install financial history mirrors",
    );
  const [seed] = await sql`
    SELECT (SELECT count(*)::int FROM club_tables) AS tables,
           (SELECT count(*)::int FROM club_settings WHERE id=1) AS settings
  `;
  if (seed.tables !== 3 || seed.settings !== 1)
    throw new Error("Database must have three club tables and club settings");
  console.log("Deployment configuration and database schema are ready.");
} catch (error) {
  // Avoid printing database URLs or provider error details in build logs.
  console.error(
    "Deployment check failed:",
    error instanceof Error && !error.message.includes("://")
      ? error.message
      : "Could not verify the database",
  );
  console.error(
    "Configure the deployment environment and apply scripts/schema.sql with npm run migrate before deploying.",
  );
  process.exitCode = 1;
}

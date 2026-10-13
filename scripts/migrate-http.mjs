import { neon } from "@neondatabase/serverless";
import { readFile } from "node:fs/promises";
const sql = neon(process.env.DATABASE_URL);
const statements = (await readFile("scripts/schema.sql", "utf8"))
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
await sql.transaction(statements.map((s) => sql.query(s, [])));
console.log("Neon schema migrated successfully, including player departures.");

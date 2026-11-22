import { neon } from "@neondatabase/serverless";
import { readFile } from "node:fs/promises";
import { sqlStatements } from "./sql-statements.mjs";
const sql = neon(process.env.DATABASE_URL);
const statements = sqlStatements(
  await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
);
const databaseUrl = new URL(process.env.DATABASE_URL);
const options = databaseUrl.searchParams.get("options") ?? "";
const schema = options.match(
  /(?:^|\s)-c\s+search_path=([A-Za-z_][A-Za-z_0-9]*)(?:$|\s)/,
)?.[1];
if (options && !schema)
  throw new Error(
    "Unsupported database options: use a simple search_path schema",
  );
await sql.transaction([
  ...(schema ? [sql.query(`SET LOCAL search_path TO "${schema}"`, [])] : []),
  ...statements.map((s) => sql.query(s, [])),
]);
console.log("Club schema and financial journal migrated successfully.");

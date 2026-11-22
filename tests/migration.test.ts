import { test } from "node:test";
import assert from "node:assert/strict";
import { sqlStatements } from "../scripts/sql-statements.mjs";
test("HTTP migration keeps SQL strings, comments and dollar-quoted function bodies intact", () => {
  const block = "DO $body$ BEGIN PERFORM 1; PERFORM 'a;b'; END $body$";
  assert.deepEqual(
    sqlStatements(`SELECT 'a;''b'; ${block}; SELECT \"semi;colon\";`),
    ["SELECT 'a;''b'", block, 'SELECT "semi;colon"'],
  );
  assert.equal(
    sqlStatements("/* nested /* ; */ comment */ SELECT 1; -- ;\nSELECT 2;")
      .length,
    2,
  );
  assert.throws(() => sqlStatements("DO $$ BEGIN;"), /Unterminated/);
});

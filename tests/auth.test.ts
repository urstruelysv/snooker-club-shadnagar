import { test } from "node:test";
import assert from "node:assert/strict";
import { scryptSync, createHmac } from "node:crypto";
import {
  signSession,
  verifySession,
  verifyPassword,
  sameOrigin,
} from "../lib/auth";
process.env.SESSION_SECRET =
  "verification-only-secret-which-is-long-enough-123456";
const salt = "verification";
process.env.STAFF_PASSWORD_HASH =
  salt + ":" + scryptSync("verification-pass", salt, 64).toString("hex");
test("staff session rejects missing, forged and expired tokens", () => {
  assert.equal(verifySession(undefined), false);
  const valid = signSession();
  assert.equal(verifySession(valid), true);
  assert.equal(verifySession(valid + "x"), false);
  const body = Buffer.from(JSON.stringify({ expires: 1 })).toString(
    "base64url",
  );
  const expired =
    body +
    "." +
    createHmac("sha256", process.env.SESSION_SECRET!)
      .update(body)
      .digest("base64url");
  assert.equal(verifySession(expired), false);
});
test("only the exact hashed password unlocks", () => {
  assert.equal(verifyPassword("verification-pass"), true);
  assert.equal(verifyPassword("wrong"), false);
});
test("mutations require the exact same origin", () => {
  assert.equal(
    sameOrigin(
      new Request("https://club.example/api/action", {
        headers: { origin: "https://club.example" },
      }),
    ),
    true,
  );
  assert.equal(
    sameOrigin(
      new Request("https://club.example/api/action", {
        headers: { origin: "https://other.example" },
      }),
    ),
    false,
  );
  assert.equal(
    sameOrigin(new Request("https://club.example/api/action")),
    false,
  );
});

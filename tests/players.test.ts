import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePlayers, customerChoice } from "../lib/players";
test("same-name profiles require an explicit selection and keep the right credit ID", () => {
  const c = [
    { id: "a", name: "Ravi", phone: "9012345678" },
    { id: "b", name: "Ravi", phone: "9098765432" },
  ];
  assert.throws(() => resolvePlayers(["Ravi"], c), /Several customers/);
  assert.deepEqual(resolvePlayers([customerChoice(c[1], 1)], c), [
    { name: "Ravi", customerId: "b" },
  ]);
  assert.deepEqual(resolvePlayers(["New player"], c), [{ name: "New player" }]);
});

test("empty or whitespace player names throw required error", () => {
  const c = [{ id: "a", name: "Ravi", phone: "9012345678" }];
  assert.deepEqual(resolvePlayers([], c), []);
  assert.throws(() => resolvePlayers(["", "   "], c), /Player name is required/);
  assert.deepEqual(resolvePlayers(["   Ravi   "], c), [
    { name: "Ravi", customerId: "a" },
  ]);
});

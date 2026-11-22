import { test } from "node:test";
import assert from "node:assert/strict";
import { deskRequest } from "../lib/sync";
test("temporary save failure retries the identical request without a second payment ID", async (t) => {
  const calls: RequestInit[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      calls.push(init);
      return new Response("{}", { status: calls.length === 1 ? 503 : 200 });
    },
  );
  const body = JSON.stringify({ id: "same-payment-id", amount: 200 });
  const response = await deskRequest(
    "/api/action",
    { method: "POST", body },
    { wait: async () => {} },
  );
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.body === body));
});
test("validation errors are not retried and aborted reads cannot overwrite newer state", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("{}", { status: 409 });
  });
  assert.equal(
    (await deskRequest("/api/action", {}, { wait: async () => {} })).status,
    409,
  );
  assert.equal(calls, 1);
  const controller = new AbortController();
  controller.abort();
  t.mock.method(globalThis, "fetch", async (_u: unknown, init: RequestInit) => {
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return new Response("{}");
  });
  await assert.rejects(
    deskRequest(
      "/api/state",
      { signal: controller.signal },
      { wait: async () => {} },
    ),
    /Abort/,
  );
});

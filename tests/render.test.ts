import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import ClubApp from "../components/club-app";

test("initial desk markup stays identical across build and browser dates", (t) => {
  const clock = t.mock.method(Date, "now", () => Date.UTC(2026, 10, 21));
  const built = renderToString(createElement(ClubApp));
  clock.mock.mockImplementation(() => Date.UTC(2026, 10, 22));
  const hydrated = renderToString(createElement(ClubApp));
  assert.equal(hydrated, built);
});

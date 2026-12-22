import test from "node:test";
import assert from "node:assert/strict";
import { budget, client } from "../../src/http.js";
import { world } from "./fakes.js";

const refusal = (status) => Object.assign(new Error("refused"), { name: "PROXY_ERR", status, errorCode: "CODE" });

test("a call that Forge refuses gives the same answer as a refusal by the product", async (t) => {
  t.mock.method(console, "error", () => {});
  const w = await world();
  w.confluence.fail = () => { throw refusal(403); };
  await assert.rejects(w.call("listPages", { query: "x" }), { code: "NO_CONFLUENCE" });
  await assert.rejects(w.call("readContract", { pageId: "5" }), { code: "NO_PAGE" });
  assert.match(console.error.mock.calls[0].arguments[0], /Confluence: 403 CODE/);
});

test("a passing fault in Forge is tried once more, and the consent request goes on", async (t) => {
  t.mock.method(console, "error", () => {});
  let calls = 0;
  const flaky = client(async () => { if (!calls++) throw refusal(503); return { status: 200, json: async () => ({ a: 1 }) }; }, "Jira");
  assert.deepEqual([(await flaky("GET", "/x")).data, calls], [{ a: 1 }, 2]);
  const down = client(async () => { throw refusal(429); }, "Jira");
  await assert.rejects(down("POST", "/x"), { code: "BUSY" });
  const consent = client(async () => { throw Object.assign(new Error("x"), { name: "NEEDS_AUTHENTICATION_ERR" }); }, "Jira");
  await assert.rejects(consent("GET", "/x"), { name: "NEEDS_AUTHENTICATION_ERR" });
});

test("reading stops before Forge would stop the function", async () => {
  await assert.rejects(budget({ timeLeft: () => 3000 }, "Too slow.").run(async () => 1), { code: "TOO_SLOW" });
  await assert.rejects(budget({ timeLeft: () => 4020 }, "Too slow.").run(() => new Promise(() => {})), { code: "TOO_SLOW" });
  assert.equal(await budget({ timeLeft: () => 55000 }, "").run(async () => 1), 1);
  const w = await world();
  await w.call("loadSample");
  w.timeLeft = () => 3000;
  await assert.rejects(w.call("getReview", { month: "2026-01" }), { code: "TOO_SLOW" });
});

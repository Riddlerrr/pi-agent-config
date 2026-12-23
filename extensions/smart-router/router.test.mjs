import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import register from "./index.ts";

const { providers: { hindsight } } = JSON.parse(readFileSync(new URL("../../models.json", import.meta.url)));
const classifier = { ...hindsight.models[0], provider: "hindsight", baseUrl: hindsight.baseUrl };

test("Pi credential command prefers the environment, falls back to private dotenv, and fails closed", t => {
  const home = mkdtempSync(join(tmpdir(), "pi-router-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".pi", "agent");
  mkdirSync(dir, { recursive: true });
  symlinkSync(new URL("../", import.meta.url), join(dir, "extensions"));
  const file = join(dir, "hindsight.env");
  writeFileSync(file, "export HINDSIGHT_API_DECISION_MODEL_API_KEY='file-token'\n", { mode: 0o600 });
  const env = { HOME: home, PATH: process.env.PATH };
  const key = () => execSync(hindsight.apiKey.slice(1), { env, encoding: "utf8" });
  assert.equal(hindsight.apiKey[0], "!");
  assert.equal(key(), "file-token");
  env.HINDSIGHT_API_DECISION_MODEL_API_KEY = " test-token ";
  assert.equal(key(), "test-token");
  env.HINDSIGHT_API_DECISION_MODEL_API_KEY = "";
  assert.equal(key(), "file-token");
  rmSync(file);
  assert.equal(key(), "");
});

function router() {
  let route, preview, notice;
  register({ registerVirtualModel: m => route = m.route, registerCommand: (_, c) => preview = c.handler });
  const registry = {
    find: (provider, id) => ({ provider, id }),
    findOfType: (type, provider, id) => type === classifier.type && provider === classifier.provider && id === classifier.id ? classifier : undefined,
    classify: mock.fn(async () => ({ stopReason: "stop", answers: { lane: { type: "choice", choice: "deep" } } })),
  };
  const ctx = { modelRegistry: registry, ui: { notify: msg => notice = msg } };
  const messages = [{ role: "user", content: [{ type: "text", text: "Translate this" }] }];
  return {
    registry,
    route: request => route({ reason: "user", messages, ...request }, ctx),
    preview: async prompt => { await preview(prompt, ctx); return notice; },
  };
}

test("native classifier sees a bounded prompt and only runs on new, unforced turns", async t => {
  const { registry, route, preview } = router();
  const result = await route();
  assert.equal(result.model.id, "gpt-6.3-astra");
  assert.match(await preview("x".repeat(5000)), /^hs-decide-1-flash: deep/);
  const [model, { state, questions }, options] = registry.classify.mock.calls[1].arguments;
  assert.equal(model, classifier);
  assert.deepEqual(state, { prompt: "x".repeat(4000) });
  assert.match(questions.lane.criteria.deep, /Planning a feature/);
  assert.equal(options.timeoutMs, 2500);
  assert.equal(options.maxRetries, 0);
  t.mock.method(globalThis, "fetch", (_, init) => assert.equal(init.redirect, "error"));
  await options.fetch("https://decide.test/v1/systemone");
  assert.match(await preview("fast: diagnose a timeout"), /gpt-6-luna · low$/);
  assert.match(await preview("deep: translate this"), /gpt-6\.3-astra · high$/);
  for (const [reason, key] of [["retry", "failed"], ["continuation", "previous"]]) {
    assert.deepEqual(await route({ reason, [key]: result }), result);
  }
  assert.equal((await route({ reason: "direct" })).model.id, "gpt-6.2-sol");
  assert.equal(registry.classify.mock.callCount(), 2);
});

test("missing or redirected models and unavailable or invalid decisions use local rules", async () => {
  const { registry, preview } = router();
  for (const model of [undefined, { ...classifier, baseUrl: "https://example.org" }]) {
    registry.findOfType = () => model;
    assert.match(await preview("Translate this"), /local fallback: text task → gpt-6-luna/);
  }
  assert.equal(registry.classify.mock.callCount(), 0);
  registry.findOfType = () => classifier;
  for (const [stopReason, type, choice] of [["error", "choice", "deep"], ["aborted", "choice", "deep"], ["stop", "choice", "other"], ["stop", "bool", "deep"]]) {
    registry.classify = async () => ({ stopReason, answers: { lane: { type, choice } } });
    assert.match(await preview("Add pagination"), /^local fallback: default → gpt-6.2-sol · xhigh$/);
  }
  registry.classify = async () => ({ stopReason: "error", errorMessage: "API key auth failed for provider hindsight" });
  assert.match(await preview("Add pagination"), /local fallback: default \(no decision token\)/);
  registry.classify = async () => { throw Error("offline"); };
  for (const prompt of ["Plan a feature for bulk export", "Plan a bugfix for empty exports", "Analyze bulk export requirements before we implement it"]) {
    assert.match(await preview(prompt), /^local fallback: .* → gpt-6\.3-astra · high$/);
  }
  assert.match(await preview("Fix the empty export bug"), /gpt-6.2-sol · xhigh$/);
});

test("a cancelled turn never routes even when Pi returns an aborted result instead of throwing", async () => {
  const { registry, route } = router();
  const controller = new AbortController();
  registry.classify = async (_, __, { signal }) => {
    assert.equal(signal, controller.signal);
    controller.abort();
    return { stopReason: "aborted", answers: {} };
  };
  await assert.rejects(route({ signal: controller.signal }), { name: "AbortError" });
});

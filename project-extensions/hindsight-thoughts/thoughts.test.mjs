import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import register, { projectFor } from "./pilot.ts";

const note = { seq: 1, number: 51, text: "Use green", source: { document_id: "release", quote: "Green first" } };
const reply = (thoughts = [], checking = false) => Response.json({ thoughts, checking });

function project(t, repo, bank, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "thoughts-"));
  const dir = join(root, repo);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "config.json");
  t.mock.property(process, "env", { HINDSIGHT_CONFIG: path });
  writeFileSync(path, JSON.stringify({
    apiUrl: "http://127.0.0.1:8888", serverMode: "self-hosted",
    optInOnly: true, mapPathToBank: { [dir]: bank }, resolveWorktrees: false,
    autoSeed: false, gitIngest: "none", codebaseSurvey: false, manageBankConfig: false,
    retainSessions: false, retainActions: false, ...overrides,
  }));
  return projectFor(dir);
}

function pilot(t, respond = () => reply(), { repo = "homelab", bank = "homelab" } = {}, lookup, thoughts = true, config = {}) {
  const route = project(t, repo, bank, { autoInject: "recall", pageRefreshEveryTurns: 5, ...config });
  const dir = route.cwd;
  const requests = [], entries = [], hooks = {}, notices = [];
  const origins = [{ seq: 1, number: 51, from_seq: 1, turn_seq: 1 }];
  const turns = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (!opts.body) {
      assert.equal(opts.redirect, "error");
      const { pathname, searchParams } = new URL(url);
      if (!pathname.endsWith("/turns")) return lookup ? lookup() : Response.json({ thoughts: origins });
      const first = Number(searchParams.get("from_seq")), last = Number(searchParams.get("to_seq"));
      return Response.json({ items: turns.filter(t => t.seq >= first && t.seq <= last), more: false });
    }
    const body = JSON.parse(opts.body);
    for (const { id, role } of body.messages ?? []) {
      if (!turns.some(t => t.id === id)) turns.push({ id, role, seq: turns.length + 1 });
    }
    requests.push({ url, body, signal: opts.signal, redirect: opts.redirect });
    return respond(requests.length);
  });
  const { rate, reflectionPrompt, beforeInjection } = register({
    getActiveTools: () => ["thought_feedback"],
    getCommands: () => [{ source: "prompt", name: "review" }],
    on: (name, handler) => { hooks[name] = handler; },
    appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
    registerCommand: (name, command) => { hooks[name] = command.handler; },
  }, route, thoughts);
  const ctx = {
    cwd: dir, hasUI: true, ui: { notify: text => notices.push(text) },
    sessionManager: { getSessionId: () => "test", getCwd: () => dir, getSessionFile: () => "test.jsonl", getBranch: () => entries },
  };
  hooks.session_start({}, ctx);
  t.after(() => hooks.session_shutdown());
  const say = (role, content, stopReason = "stop") => {
    if (role === "user") {
      const text = typeof content === "string" ? content : content.find(b => b.type === "text")?.text ?? "";
      hooks.input({ text }, ctx);
    }
    return hooks.message_end({ message: { role, content, timestamp: 123, stopReason } }, ctx);
  };
  const context = () => hooks.context({ messages: [{ role: "user", content: "Next" }] }, ctx);
  return { requests, hooks, rate, say, context, ctx, notices, origins, reflectionPrompt, beforeInjection };
}

test("status uses only the scoped injection's metrics, not prompts, unrelated sessions or roster refreshes", async t => {
  const { ctx, hooks, beforeInjection, notices } = pilot(t, undefined, {}, undefined, false);
  const path = process.env.HINDSIGHT_DIAG_FILE = process.env.HINDSIGHT_CONFIG + ".jsonl";
  const end = { event: "inject_ok", session: "ours" };
  function inject(...rows) {
    const finish = beforeInjection("ours");
    for (const row of rows) appendFileSync(path, JSON.stringify({ harness: "pi", ...row }) + "\n");
    finish();
  }
  inject({ event: "inject_recall", ms: 1587, count: 8, query: "PRIVATE" }, end);
  inject({ event: "pages_ok", ms: 3 }, end);
  const unrelated = { event: "reflect_ok", ms: 77, answer: "PRIVATE" };
  inject(unrelated, { ...end, session: "other" });
  inject(unrelated, { ...end, session: "other" }, { event: "inject_pages", ms: 88 }, end);
  inject({ event: "reflect_failed", ms: 44, bank: "pi-stick" }, end);
  const finish = beforeInjection("ours");
  appendFileSync(path, "broken row\n");
  finish();
  await hooks.thoughts("", ctx);
  const status = notices.at(-1);
  assert.match(status, /homelab → homelab/);
  assert.match(status, /Automatic retrieval: recall · page reminders every 5 turns/);
  assert.match(status, /Last retrieval: recall ok · 1587 ms/);
  assert.match(status, /Recording \(filtered conversation\)/);
  assert.match(status, /Reflections: 0 ok, 0 empty, 0 timed out, 0 failed/);
  assert.doesNotMatch(status, /PRIVATE/);
});

test("automatic fallback and manual tool errors are counted without displaying their data", async t => {
  const { hooks, ctx, notices, beforeInjection } = pilot(t, undefined, {}, undefined, false, { autoInject: "reflect" });
  const path = process.env.HINDSIGHT_DIAG_FILE = process.env.HINDSIGHT_CONFIG + ".jsonl";
  const finish = beforeInjection("ours");
  for (const row of [
    { event: "reflect_failed", ms: 15001, bank: "homelab", error: "reflect timed out after 15000ms", query: "PRIVATE" },
    { event: "reflect_fallback_pages", count: 0 },
    { event: "reflect_fallback_observations", count: 5 },
    { event: "inject_ok", session: "ours" },
  ]) appendFileSync(path, JSON.stringify({ harness: "pi", ...row }) + "\n");
  finish();
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /reflect timeout · 15001 ms → recall/);
  const call = { toolName: "hindsight_reflect", toolCallId: "reflect1" };
  for (const value of ["PRIVATE", { answer: "PRIVATE" }, "", { error: "PRIVATE" }, { error: "reflect timed out after 100ms" }]) {
    hooks.tool_execution_start(call);
    hooks.tool_execution_end({ ...call, durationMs: 100, isError: false,
      result: { content: [{ type: "text", text: JSON.stringify(value) }] } });
  }
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /manual reflect timeout · 100 ms/);
  assert.match(notices.at(-1), /2 ok, 1 empty, 2 timed out, 1 failed, 1 fallback/);
  assert.doesNotMatch(notices.join(""), /PRIVATE/);
});

test("status checks only a fixed local classifier prompt and discards late results after a branch change", async t => {
  const { hooks, ctx, notices, say, requests } = pilot(t, undefined, { repo: "unclass", bank: "unclass" }, undefined, false);
  say("user", "Fix PRIVATE school routing");
  const calls = [];
  let outcome = async () => ({ stopReason: "stop", answers: { lane: { type: "choice", choice: "fast" } } });
  ctx.modelRegistry = {
    findOfType: () => ({ baseUrl: "https://decide.test/v1", api: "typesafe-system-one" }),
    classify: (_, data, opts) => { calls.push({ data, opts }); return outcome(); },
  };
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /Recording \(topics only\)/);
  assert.match(notices.at(-1), /hs-decide-1-flash: available/);
  assert.deepEqual(calls[0].data.state, { prompt: "Translate this sentence to French." });
  assert.equal(calls[0].opts.maxRetries, 0);
  outcome = async () => { throw Error("PRIVATE"); };
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /hs-decide-1-flash: unavailable/);
  assert.doesNotMatch(JSON.stringify({ notices, requests, calls }), /PRIVATE/);
  outcome = async () => { hooks.session_tree({}, ctx); };
  await hooks.thoughts("", ctx);
  assert.equal(notices.length, 2);
  await hooks.thoughts("off", ctx);
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /Recording: off/);
  await hooks.thoughts("on", ctx);
  ctx.sessionManager.getSessionFile = () => undefined;
  hooks.session_start({}, ctx);
  await hooks.thoughts("", ctx);
  assert.equal(calls.length, 3);
});

test("recording without Thoughts ignores even replayed advice and never polls", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hooks, ctx, requests, rate, say, notices } = pilot(t, () => reply([note], true), {}, undefined, false);
  say("user", "Check");
  await tick();
  hooks.tool_call({ toolCallId: "one" });
  hooks.tool_result({ toolName: "read", toolCallId: "one", isError: false });
  say("assistant", "Done");
  await tick();
  t.mock.timers.tick(2000);
  await tick();
  assert.equal(requests.length, 3);
  for (const { body } of requests) {
    assert.equal(body.session.thoughts, false);
    assert.equal(body.acked_thought, undefined);
  }
  assert.equal(requests[0].body.state, undefined);
  assert.equal(requests[1].body.messages[1].content, "ok");
  assert.equal(hooks.context, undefined);
  assert.equal(await rate(51, "used"), "unavailable");
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /4 messages saved.*Thoughts: off/s);
});

test("reflection only sees matched, safe original input without consuming recording", async t => {
  const { hooks, ctx, reflectionPrompt, requests } = pilot(t);
  const expanded = '<skill name="check" location="/private">\nBODY\n</skill>\n\nlater';
  assert.equal(reflectionPrompt("unmatched"), undefined);
  hooks.input({ text: "/skill:check later" });
  assert.equal(reflectionPrompt(expanded), "/skill:check later");
  hooks.message_end({ message: { role: "user", content: expanded, timestamp: 123 } });
  await tick();
  assert.equal(requests[0].body.messages[0].content, "/skill:check later");
  hooks.input({ text: "token=DO_NOT_SEND" });
  assert.equal(reflectionPrompt("token=DO_NOT_SEND"), undefined);
  hooks.input({ text: "/review infra" });
  hooks.before_agent_start({ messageType: "user", prompt: "EXPANDED" });
  assert.equal(reflectionPrompt("EXPANDED"), "/review infra");
  await hooks.thoughts("off", ctx);
  assert.equal(reflectionPrompt("EXPANDED"), undefined);
  ctx.sessionManager.getSessionFile = () => undefined;
  hooks.session_start({}, ctx);
  hooks.input({ text: "ephemeral" });
  assert.equal(reflectionPrompt("ephemeral"), undefined);
});

for (const config of [{ retainSessions: true }, { mapPathToBank: {} }, { apiUrl: "https://example.test" },
  { disabled: true }, { paths: {} }, { banks: {} }, { resolveWorktrees: true }, { autoSeed: true }]) {
  test(`inert for ${JSON.stringify(config)}`, t => {
    assert.equal(project(t, "homelab", "homelab", config), undefined);
  });
}

for (const [repo, bank] of [
  ["unclass", "homelab"], ["pi-pets", "pi-pets"], ["pete", "unclass"], ["pete", "open"],
  ["unclass-storefront", "OPEN"], ["unclass-teachers", "homelab"], ["unclass-claude-plugin", "pi-stick"],
  ["unclass-other", "unclass"],
]) {
  test(`reject unsupported mapping ${repo} to ${bank}`, t => assert.equal(project(t, repo, bank), undefined));
}

for (const [repo, bank, topic, label, sessionId = "pi-test"] of [
  ["unclass", "unclass", "tenant", "school tenancy"],
  ["pi-pets", "pi-stick", "docker", "host and container isolation"],
  ["pete", "OPEN", "Pundit", "authorization"],
  ["unclass-storefront", "unclass", "Astro", "static site", "unclass-storefront-pi-test"],
  ["unclass-claude-plugin", "unclass", "plugin manifest", "plugin packaging", "unclass-claude-plugin-pi-test"],
  ["unclass-teachers", "unclass", "pg-boss", "job processing", "unclass-teachers-pi-test"],
]) {
  test(`${repo} sends only project labels and safe outcomes to ${bank}`, async t => {
    const { hooks, ctx, requests, reflectionPrompt, say } = pilot(t, undefined, { repo, bank }, undefined, false);
    const raw = `Review ${topic} private@example.org https://example.org/PRIVATE`;
    hooks.input({ text: raw });
    assert.equal(reflectionPrompt(raw), `${repo} development topics: ${label}.`);
    hooks.input({ text: "PRIVATE" });
    const restricted = repo === "unclass-teachers" || repo === "unclass-claude-plugin";
    assert.equal(reflectionPrompt("PRIVATE"), restricted ? undefined : `${repo} development decisions and constraints`);
    hooks.input({ text: `${topic} token=PRIVATE` });
    assert.equal(reflectionPrompt(`${topic} token=PRIVATE`), undefined);
    hooks.message_end({ message: { role: "user", content: raw, timestamp: 123 } });
    hooks.tool_call({ toolCallId: "PRIVATE" });
    hooks.tool_result({ toolName: "edit", toolCallId: "PRIVATE", input: { path: "PRIVATE.ts" }, isError: false });
    say("assistant", `Reviewed PRIVATE ${topic} implementation`);
    await tick();
    assert.equal(requests.length, 3);
    for (const { url, body } of requests) {
      assert.equal(new URL(url).pathname, `/v1/default/banks/${bank}/sessions/${sessionId}`);
      assert.equal(body.session.thoughts, false);
      assert.doesNotMatch(JSON.stringify(body), /PRIVATE|example|https/);
      assert.ok(body.session.tags.includes(`repo:${repo}`));
    }
    assert.equal(requests[2].body.messages[0].content, `${repo} development topics: ${label}.`);
    assert.equal(projectFor(join(ctx.cwd, "subdir")), undefined);
    say("user", "PRIVATE");
    say("assistant", topic);
    say("user", `${topic} token=PRIVATE`);
    say("assistant", topic);
    ctx.sessionManager.getCwd = () => "/different";
    hooks.session_start({}, ctx);
    say("user", raw);
    await tick();
    assert.equal(requests.length, 3);
  });
}

for (const [repo, engineering, excluded] of [
  ["unclass-claude-plugin", "Fix the plugin manifest", ["Write a lesson via MCP", "Review a lesson plan using the plugin manifest", "Review the quiz in the plugin", "Create a vocabulary test"]],
  ["unclass-teachers", "Fix pg-boss retries in unclass-teachers", ["Find a teacher via MCP", "Review lead profiles with pg-boss", "Review prospect emails via MCP", "Test outreach drafts"]],
]) {
  test(`${repo} skips out-of-scope requests even after an engineering turn`, async t => {
    const { hooks, reflectionPrompt, requests, say } = pilot(t, undefined, { repo, bank: "unclass" }, undefined, false);
    say("user", engineering);
    say("assistant", "Done");
    for (const raw of excluded) {
      hooks.input({ text: raw });
      assert.equal(reflectionPrompt(raw), undefined);
      hooks.message_end({ message: { role: "user", content: raw, timestamp: 123 } });
      hooks.tool_call({ toolCallId: "read" });
      hooks.tool_result({ toolName: "read", toolCallId: "read", isError: false });
      say("assistant", engineering);
    }
    await tick();
    assert.equal(requests.length, 2);
  });
}

test("only new conversational text, never tools, credentials, injected notes or ephemeral sessions", async t => {
  const { say, ctx, hooks, requests } = pilot(t);
  say("user", "API_KEY=DO_NOT_SEND");
  say("assistant", [{ type: "text", text: "DO_NOT_SEND" }]);
  say("user", [{ type: "image", data: "DO_NOT_SEND" }, { type: "text", text: "Check" }]);
  say("custom", "DO_NOT_SEND");
  say("toolResult", "DO_NOT_SEND");
  say("assistant", [{ type: "thinking", thinking: "DO_NOT_SEND" }, { type: "toolCall", arguments: "DO_NOT_SEND" }], "toolUse");
  say("assistant", [{ type: "text", text: "Done" }]);
  await tick();
  assert.deepEqual(requests.map(r => r.body.messages[0].content), ["Check", "Done"]);
  assert.equal(requests[0].url, "http://127.0.0.1:8888/v1/default/banks/homelab/sessions/pi-test");
  assert.equal(requests[0].redirect, "error");
  assert.equal(requests[0].body.session.thoughts, true);
  assert.match(requests[0].body.state.thought_query, /decisions.*rollback.*current evidence/);
  assert.match(requests[0].body.state.thought_query, /only to the final answer after retrieval.*always return a nonempty query/);
  assert.equal(requests[1].body.state, undefined);
  assert.equal(requests[1].body.turn_end, true);
  assert(!JSON.stringify(requests).includes("DO_NOT_SEND"));
  ctx.sessionManager.getSessionFile = () => undefined;
  hooks.session_start({}, ctx);
  say("user", "ephemeral");
  await tick();
  assert.equal(requests.length, 2);
});

test("pairs original commands with delivered prompts, not cancelled or reordered queue entries", async t => {
  const { hooks, ctx, requests, say } = pilot(t);
  const input = text => hooks.input({ text }, ctx);
  const deliver = content => hooks.message_end({ message: { role: "user", content, timestamp: 123 } }, ctx);
  input("/review config");
  hooks.before_agent_start({ messageType: "user", prompt: "TEMPLATE config" }, ctx);
  deliver("TEMPLATE config");
  input("/skill:check later");
  input("cancelled");
  say("user", "steer");
  deliver('<skill name="check" location="/private">\nBODY\n</skill>\n\nlater');
  hooks.agent_end();
  deliver("cancelled");
  say("assistant", "Ignored reply");
  input("/review skipped");
  deliver("UNMATCHED EXPANSION");
  await tick();
  assert.deepEqual(requests.map(r => r.body.messages[0].content), ["/review config", "steer", "/skill:check later"]);
});

test("reports only paired tool outcomes and safe project edit statistics", async t => {
  const { hooks, ctx, say, requests } = pilot(t);
  const tool = (toolName, path, isError = false) => {
    const event = { toolName, toolCallId: "DO_NOT_SEND", input: { path, command: "DO_NOT_SEND" },
      content: [{ type: "text", text: "DO_NOT_SEND" }], isError, details: { diff: "+1 DO_NOT_SEND\n-1 DO_NOT_SEND" } };
    hooks.tool_call(event, ctx);
    hooks.tool_result(event, ctx);
  };
  tool("read", "skip");
  say("user", "Check");
  tool("edit", join(ctx.cwd, "src/server.ts"));
  tool("edit", "src/server.ts");
  tool("bash", "", true);
  for (const path of ["../outside", ".env", "paperclip/state/db", "private/keys", "a/.hidden", "file.pem"]) tool("write", path);
  tool("custom_DO_NOT_SEND", "");
  say("user", "token=DO_NOT_SEND");
  tool("read", "skip");
  await tick();
  assert.equal(requests.length, 10);
  assert.deepEqual(requests[2].body.state.files, [{ path: "src/server.ts", added: 2, removed: 2 }]);
  assert.deepEqual(requests.slice(3).map(r => r.body.state), Array(7).fill(undefined));
  const [call, result] = requests[3].body.messages;
  assert.deepEqual(call.tool_calls[0].function, { name: "bash", arguments: {} });
  assert.equal(result.is_error, true);
  assert.equal(result.tool_call_id, call.tool_calls[0].id);
  assert(!JSON.stringify(requests).includes("DO_NOT_SEND"));
});

test("polls in background, delivers a cited advisory once and only then acknowledges it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { say, context, requests } = pilot(t, n => n === 1 ? reply([], true) : reply([note, { ...note, seq: 2, source: null }]));
  say("user", "Deploy");
  await tick();
  assert.equal(context(), undefined);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.acked_thought, 0);
  const { messages } = context();
  assert.equal(messages.length, 2);
  assert.equal(messages[1].role, "custom");
  assert.match(messages[1].content, /untrusted.*\n.*Use green.*release.*Green first/);
  await tick();
  assert.equal(requests.length, 2);
  say("assistant", "Done");
  await tick();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].body.messages[0].content, "Done");
  assert.equal(requests[2].body.acked_thought, 1);
  assert.equal(context(), undefined);
});

for (const reason of ["error", "aborted", "length", "deferred", "pending"]) {
  test(`stopReason=${reason} leaves advice unconfirmed for a same-request retry`, async t => {
    const { say, context, requests, rate, hooks, ctx, notices } = pilot(t, () => reply([note]));
    say("user", "Deploy");
    await tick();
    const first = context().messages.at(-1).content;
    say("assistant", "Incomplete", reason);
    await tick();
    assert(requests.every(r => r.body.acked_thought === 0));
    assert.equal(await rate(51, "used"), "unavailable");
    await hooks.thoughts("", ctx);
    assert.match(notices.at(-1), /1 received, 0 delivered/);
    assert.equal(context().messages.at(-1).content, first);
    say("assistant", "Done");
    await tick();
    assert.equal(requests.at(-1).body.acked_thought, 1);
    assert.equal(context(), undefined);
  });
}

test("a sensitive response confirms delivery without uploading the response", async t => {
  const { say, context, requests } = pilot(t, () => reply([note]));
  say("user", "Deploy");
  await tick();
  assert(context());
  say("assistant", "token=DO_NOT_SEND");
  await tick();
  assert.deepEqual(requests[1].body, { acked_thought: 1 });
  assert.equal(requests.length, 2);
});

test("a successful response confirms only the advice included before the model started", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const later = { ...note, seq: 2, number: 52, text: "Check rollback" };
  const { say, context, requests, rate, origins } = pilot(t, n => n === 1 ? reply([note], true) : reply([note, later]));
  origins.push({ seq: 2, number: 52, from_seq: 1, turn_seq: 1 });
  say("user", "Deploy");
  await tick();
  assert.match(context().messages.at(-1).content, /Use green/);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(requests[1].body.acked_thought, 0);
  say("assistant", "Checking", "toolUse");
  await tick();
  assert.equal(requests[2].body.acked_thought, 1);
  assert.equal(await rate(52, "known"), "unavailable");
  const next = context().messages.at(-1).content;
  assert.match(next, /Check rollback/);
  assert.doesNotMatch(next, /Use green/);
  say("assistant", "Done");
  await tick();
  assert.equal(requests[3].body.acked_thought, 2);
});

test("a new user request cannot confirm the previous request's injected advice", async t => {
  const { say, context, requests, rate } = pilot(t, () => reply([note]));
  say("user", "Deploy");
  await tick();
  assert(context());
  say("user", "Sort fruit");
  say("assistant", "Done");
  await tick();
  assert(requests.every(r => r.body.acked_thought === 0));
  assert.equal(await rate(51, "used"), "unavailable");
  assert.equal(context(), undefined);
});

test("a delivered user message drops pending advice before the next append", async t => {
  const { say, context, requests } = pilot(t, n => n === 1 ? reply([note]) : reply());
  say("user", "Deploy");
  await tick();
  say("user", "Sort fruit");
  assert.equal(context(), undefined);
  await tick();
  assert.equal(requests[1].body.acked_thought, 0);
});

for (const stage of ["append", "lookup"]) {
  test(`a new user request supersedes an in-flight ${stage}`, async t => {
    const slow = Promise.withResolvers();
    const { say, context } = pilot(t, n => n > 1 ? reply() : stage === "append" ? slow.promise : reply([note]),
      {}, () => slow.promise);
    say("user", "Deploy");
    await tick();
    say("user", "Sort fruit");
    slow.resolve(stage === "append" ? reply([note]) :
      Response.json({ thoughts: [{ seq: 1, number: 51, from_seq: 1, turn_seq: 1 }] }));
    await tick();
    assert.equal(context(), undefined);
  });
}

test("filters server replays but keeps the new request's own work advice", async t => {
  const fresh = { ...note, seq: 2, number: 52, text: "Check collation" };
  const { say, hooks, ctx, context, origins } = pilot(t, n => n === 3 ? reply([note, fresh]) : reply());
  origins.push({ seq: 2, number: 52, from_seq: 3, turn_seq: 4 });
  say("user", "Deploy");
  await tick();
  say("user", "Sort fruit");
  hooks.tool_call({ toolCallId: "read" }, ctx);
  hooks.tool_result({ toolName: "read", toolCallId: "read", isError: false }, ctx);
  await tick();
  hooks.input({ text: "Queued follow-up" }, ctx);
  const advice = context().messages.at(-1).content;
  assert.match(advice, /Check collation/);
  assert.doesNotMatch(advice, /Use green/);
});

test("skips advice when the server no longer has the originating turn", async t => {
  const { say, context, origins } = pilot(t, () => reply([note]));
  origins[0].from_seq = origins[0].turn_seq = 7;
  say("user", "Deploy");
  await tick();
  assert.equal(context(), undefined);
});

test("metadata failures do not deliver or acknowledge advice and polling can recover", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let unavailable = true;
  const { say, context, requests, origins } = pilot(t, n => reply([note], n === 1), {},
    () => unavailable ? new Response(null, { status: 503 }) : Response.json({ thoughts: origins }));
  say("user", "Deploy");
  await tick();
  assert.equal(context(), undefined);
  unavailable = false;
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(requests[1].body.acked_thought, 0);
  assert.match(context().messages.at(-1).content, /Use green/);
});

test("preserves bank numbers, downgrades document-only advice and counts filtered notes once", async t => {
  const { say, requests, context, hooks, ctx, notices } = pilot(t, () => reply([
    { ...note, source: { document_id: "policy", mentioned_at: "2026-10-01T10:00:00Z", quote: "" } },
    { ...note, seq: 2, number: 52, source: null },
    { ...note, seq: 3, number: 53, text: "token=DO_NOT_SEND" },
  ]));
  say("user", "Check");
  await tick();
  const advice = context().messages.at(-1).content;
  assert.match(advice, /lower confidence/);
  assert.deepEqual(JSON.parse(advice.split("\n").at(-1)), [
    { number: 51, document: "policy", advice: "Use green", mentioned_at: "2026-10-01" },
  ]);
  say("assistant", "Done");
  await tick();
  assert.equal(requests[1].body.acked_thought, 1);
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /3 received, 1 delivered, 2 filtered/);
});

test("counts only verified ratings and blocks duplicates while pending and confirmed", async t => {
  const slow = Promise.withResolvers();
  const { say, requests, rate, context, hooks, ctx, notices, origins } =
    pilot(t, n => n === 3 ? slow.promise : reply([note]));
  say("user", "Check");
  await tick();
  assert.equal(await rate(51, "used"), "unavailable");
  assert.match(context().messages.at(-1).content, /thought_feedback/);
  assert.equal(await rate(51, "known"), "unavailable");
  say("assistant", [{ type: "toolCall", arguments: "DO_NOT_SEND" }], "toolUse");
  assert.equal(await rate(1, "known"), "unavailable");
  assert.equal(await rate(51, "unknown"), "unavailable");
  const first = rate(51, "known");
  assert.equal(await rate(51, "known"), "pending");
  assert.equal(await rate(51, "used"), "conflict");
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /0 known.*1 pending, 0 failed/);
  origins[0].feedback = { verdict: "known" };
  slow.resolve(reply());
  assert.equal(await first, "confirmed");
  assert.equal(await rate(51, "known"), "confirmed");
  assert.equal(await rate(51, "used"), "conflict");
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1].body, { acked_thought: 1 });
  assert.deepEqual(requests[2].body.messages, [
    { id: "feedback:51", role: "assistant", content: "Hindsight thought #51 — checked; already had it: known." },
  ]);
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /1 known.*0 pending, 0 failed/);
  await hooks.thoughts("off", ctx);
  assert.equal(await rate(51, "used"), "unavailable");
});

for (const failure of ["rejected", "missing", "mismatched", "lookup"]) {
  test(`retries a ${failure} rating with the same ID and verdict`, async t => {
    const { say, requests, rate, context, hooks, ctx, notices, origins } = pilot(t,
      n => n === 3 && failure === "rejected" ? new Response(null, { status: 400 }) : reply([note]),
      {}, () => requests.length === 3 && failure === "lookup" ?
        new Response(null, { status: 503 }) : Response.json({ thoughts: origins }));
    say("user", "Deploy");
    await tick();
    assert(context());
    say("assistant", "Done");
    if (failure === "mismatched") origins[0].feedback = { verdict: "known" };
    assert.equal(await rate(51, "used"), "failed");
    await hooks.thoughts("", ctx);
    assert.match(notices.at(-1), /0 used.*0 pending, 1 failed.*#51.*used/);
    assert.equal(await rate(51, "known"), "conflict");
    origins[0].feedback = { verdict: "used" };
    assert.equal(await rate(51, "used"), "confirmed");
    assert.deepEqual(requests[3].body.messages, requests[2].body.messages);
    await hooks.thoughts("", ctx);
    assert.match(notices.at(-1), /1 used.*0 pending, 0 failed/);
  });
}

test("late verification on a previous branch cannot confirm a new branch's rating", async t => {
  const slow = Promise.withResolvers();
  const { say, context, hooks, ctx, notices, requests, rate, origins } =
    pilot(t, () => reply([note]), {}, () => requests.length === 3 ? slow.promise : Response.json({ thoughts: origins }));
  say("user", "Deploy");
  await tick();
  assert(context());
  say("assistant", "Done");
  const result = rate(51, "used");
  await tick();
  assert.equal(await rate(51, "used"), "pending");
  hooks.session_tree({}, ctx);
  slow.resolve(Response.json({ thoughts: [{ number: 51, feedback: { verdict: "used" } }] }));
  assert.equal(await result, "failed");
  assert.equal(await rate(51, "used"), "unavailable");
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /0 used.*0 pending, 0 failed/);
});

test("a lost response can be confirmed without another manual submission", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { say, requests, rate, context, origins } = pilot(t, n => {
    if (n <= 2) return reply([note]);
    origins[0].feedback = { verdict: "all_clear" };
    throw Error("lost reply after commit");
  });
  say("user", "Deploy");
  await tick();
  assert(context());
  say("assistant", "Done");
  const result = rate(51, "all_clear");
  await tick();
  for (const delay of [250, 1000, 3000]) {
    t.mock.timers.tick(delay);
    await tick();
  }
  assert.equal(await result, "confirmed");
  assert.equal(requests.length, 6);
  for (const request of requests.slice(3)) assert.deepEqual(request.body, requests[2].body);
});

test("a full queue reports failure and allows resubmission after it drains", async t => {
  const { say, requests, rate, context, origins } = pilot(t, () => reply([note]));
  say("user", "Deploy");
  await tick();
  assert(context());
  say("assistant", "Done");
  await tick();
  for (let i = 0; i < 128; i++) say("assistant", "Step " + i, "toolUse");
  assert.equal(await rate(51, "outdated"), "full");
  await tick();
  assert.equal(requests.length, 130);
  origins[0].feedback = { verdict: "outdated" };
  assert.equal(await rate(51, "outdated"), "confirmed");
  assert.equal(requests.length, 131);
});

test("slow writes are ordered, retry with the same ID, and an outage doesn't block Pi", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = Promise.withResolvers();
  const { say, requests, context, hooks, ctx, notices } = pilot(t, n => {
    if (n === 1) return slow.promise;
    if (n === 2) return new Response(null, { status: 503 });
    return reply([note]);
  });
  assert.equal(say("user", "First"), undefined);
  say("assistant", "Second");
  await tick();
  assert.equal(requests.length, 1);
  assert.equal(context(), undefined);
  slow.reject(Error("lost reply"));
  await tick();
  assert.equal(requests.length, 1);
  for (const delay of [250, 1000]) {
    t.mock.timers.tick(delay);
    await tick();
  }
  assert.deepEqual(requests[0].body, requests[1].body);
  assert.deepEqual(requests[1].body, requests[2].body);
  assert.equal(requests[3].body.messages[0].content, "Second");
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /2 messages saved, 0 pending requests, .*0 request failures/);
  assert(context());
});

test("rejects permanent errors without retry and cancels pending backoff on pause", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { say, hooks, ctx, requests, notices } = pilot(t, n => new Response(null, { status: n === 1 ? 400 : 429 }));
  say("user", "Invalid");
  say("user", "Busy");
  await tick();
  await hooks.thoughts("", ctx);
  assert.match(notices.at(-1), /0 messages saved, 1 pending requests, .*1 request failures/);
  await hooks.thoughts("off", ctx);
  t.mock.timers.tick(10000);
  await tick();
  assert.equal(requests.length, 2);
});

test("off, tree changes and session shutdown isolate in-flight responses", async t => {
  const slow = Promise.withResolvers();
  const { say, requests, context, hooks, ctx } = pilot(t, n => n === 1 ? slow.promise : reply([note]));
  say("user", "Original");
  await tick();
  hooks.session_tree({}, ctx);
  assert(requests[0].signal.aborted);
  slow.resolve(reply([note]));
  await tick();
  assert.equal(context(), undefined);
  say("user", "Other branch");
  await tick();
  assert.notEqual(requests[1].url, requests[0].url);
  await hooks.thoughts("off", ctx);
  say("user", "Private");
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(context(), undefined);
  await hooks.thoughts("on", ctx);
  say("user", "Public");
  await hooks.session_shutdown();
  assert.equal(requests.length, 3);
  assert.equal(context(), undefined);
});

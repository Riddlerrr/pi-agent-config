import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { classifyLane } from "../../extensions/smart-router/index.ts";

export async function decisionStatus(ctx: ExtensionContext) {
  try {
    const result = await classifyLane("Translate this sentence to French.", ctx, ctx.signal);
    if (!result) return "not configured";
    const lane = result.answers?.lane;
    if (result.stopReason === "stop" && lane?.type === "choice" && ["fast", "normal", "deep"].includes(lane.choice)) {
      return "available";
    }
  } catch { /* Never display provider errors or credentials. */ }
  return "unavailable";
}

// Coding Agents 0.10.1 labels only the final injection with a session ID.
// Read just this hook's append, rejecting rotation and overlapping injections.
function injectionWindow(session: string) {
  const path = process.env.HINDSIGHT_DIAG_FILE || join(homedir(), ".hindsight/coding-agents-logs/diag.jsonl");
  const before = statSync(path, { throwIfNoEntry: false });
  return () => {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const after = fstatSync(fd);
      const offset = before?.size ?? 0;
      const size = after.size - offset;
      if (!after.isFile() || (before && before.ino !== after.ino) || size <= 0 || size > 65536) return;
      const bytes = Buffer.alloc(size);
      if (readSync(fd, bytes, 0, size, offset) !== size) return;
      const rows = bytes.toString().trimEnd().split("\n").map(line => JSON.parse(line)).filter(r => r.harness === "pi");
      const ends = rows.filter(r => r.event === "inject_ok" || r.event === "inject_empty");
      if (ends.length !== 1 || ends[0] !== rows.at(-1) || ends[0].session !== session) return;
      return rows;
    } finally {
      closeSync(fd);
    }
  };
}

type Outcome = "ok" | "empty" | "timeout" | "failed";
const timedOut = (error: unknown) => typeof error === "string" && /^reflect timed out after \d+ms/.test(error);

function readAttempt(read: ReturnType<typeof injectionWindow>, bank: string) {
  const rows = read();
  if (!rows) return;
  const attempts = rows.filter(r => /^(inject_(recall|pages)(_failed)?|reflect_(ok|empty|failed))$/.test(r.event));
  if (attempts.length !== 1) return;
  const row = attempts[0];
  if ((row.bank && row.bank !== bank) || !Number.isSafeInteger(row.ms) || row.ms < 0) return;
  const method = row.event.startsWith("reflect_") ? "reflect" : row.event.startsWith("inject_pages") ? "pages" : "recall";
  let outcome: Outcome = "ok";
  if (row.event.endsWith("_failed")) outcome = timedOut(row.error) ? "timeout" : "failed";
  else if (row.count === 0 || row.event === "reflect_empty") outcome = "empty";
  const hit = rows.find(r => /^reflect_fallback_(pages|observations)$/.test(r.event) && r.count > 0);
  const fallback = !hit ? "" : hit.event === "reflect_fallback_pages" ? " → pages" : " → recall";
  if (hit && row.event !== "reflect_failed") return;
  return { method, outcome, fallback, ms: row.ms };
}

export function diagnostics(bank: string) {
  let last = "none observed this segment";
  const reflections = { ok: 0, empty: 0, timeout: 0, failed: 0, fallback: 0 };

  return {
    beforeInjection(session: string) {
      let read: ReturnType<typeof injectionWindow>;
      try {
        read = injectionWindow(session);
      } catch {
        return;
      }
      return () => {
        try {
          const attempt = readAttempt(read, bank);
          if (!attempt) return;
          const { method, outcome, ms, fallback } = attempt;
          last = `${method} ${outcome} · ${ms} ms${fallback}`;
          if (method === "reflect") reflections[outcome]++;
          if (fallback) reflections.fallback++;
        } catch { /* Missing or malformed diagnostics must not interrupt memory injection. */ }
      };
    },
    // Pi receives the official tool's JSON-encoded {error} as a normal text result.
    reflected(text: string, isError: boolean, ms: number) {
      let outcome: Outcome = "failed";
      if (!isError) {
        try {
          const value = JSON.parse(text);
          const answer = typeof value === "string" ? value : value?.answer;
          if (typeof answer === "string") outcome = answer.trim() ? "ok" : "empty";
          else if (timedOut(value?.error)) outcome = "timeout";
        } catch { /* malformed or disabled tool */ }
      }
      reflections[outcome]++;
      last = `manual reflect ${outcome} · ${Math.round(ms)} ms`;
    },
    status() {
      const { ok, empty, timeout, failed, fallback } = reflections;
      return `Last retrieval: ${last}\nReflections: ${ok} ok, ${empty} empty, ${timeout} timed out, ${failed} failed, ${fallback} fallback${fallback === 1 ? "" : "s"}`;
    },
  };
}

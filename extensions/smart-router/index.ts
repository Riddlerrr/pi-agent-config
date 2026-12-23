import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const provider = "openai-codex";
const criteriaPath = join(dirname(fileURLToPath(import.meta.url)), "hindsight-criteria.md");
const lanes = {
  fast: { id: "gpt-6-luna", thinkingLevel: "low" },
  normal: { id: "gpt-6.2-sol", thinkingLevel: "xhigh" },
  deep: { id: "gpt-6.3-astra", thinkingLevel: "high" },
} as const;

// Local fallback when the homelab classifier can't decide.
const rules: [RegExp, keyof typeof lanes, string][] = [
  [/\b(architecture|trade-?offs?|root cause|deadlock|diagnose)\b/i, "deep", "design or diagnosis"],
  [/^(summari[sz]e|translate|rephrase|define)\b/i, "fast", "text task"],
  [/^(?:please |let's |can (?:you|we) )?(?:plan|planning)\b|\b(?:implementation plan|plan (?:for|how to|a fix))\b/i, "deep", "implementation planning"],
  [/\b(?:analy[sz](?:e|ing)|analysis of|assess|scope)\b[^.!?\n]*\b(?:features?|requirements?|implement(?:ation)?)\b/i, "deep", "pre-implementation analysis"],
];

export async function classifyLane(text: string, ctx: ExtensionContext, signal?: AbortSignal) {
  const model = ctx.modelRegistry.findOfType("classifier", "hindsight", "hs-decide-1-flash");
  if (!model || model.baseUrl !== "https://decide.test/v1" || model.api !== "typesafe-system-one") return;
  const criteria = parseEnv(await readFile(criteriaPath, "utf8"));
  return ctx.modelRegistry.classify(model, {
    state: { prompt: text.slice(0, 4000) },
    questions: { lane: {
      type: "choice", instructions: criteria.instructions,
      criteria: { fast: criteria.fast, normal: criteria.normal, deep: criteria.deep },
    } },
  }, {
    signal, timeoutMs: 2500, maxRetries: 0,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
  });
}

async function choose(text: string, ctx: ExtensionContext, signal?: AbortSignal) {
  signal?.throwIfAborted();
  text = text.trim();
  const prefix = /^(fast|deep):/i.exec(text)?.[1].toLowerCase();
  if (prefix === "fast" || prefix === "deep") return { ...lanes[prefix], why: prefix + ": override" };

  const result = text ? await classifyLane(text, ctx, signal).catch(() => undefined) : undefined;
  signal?.throwIfAborted(); // Pi can return an aborted result instead of throwing.
  const answer = result?.stopReason === "stop" ? result.answers?.lane : undefined;
  const lane = answer?.type === "choice" ? answer.choice : undefined;
  if (lane === "fast" || lane === "normal" || lane === "deep") {
    return { ...lanes[lane], why: "hs-decide-1-flash: " + lane };
  }
  const rule = rules.find(([pattern]) => pattern.test(text));
  const hint = result?.errorMessage?.startsWith("API key auth failed") ? " (no decision token)" : "";
  return { ...lanes[rule?.[1] ?? "normal"], why: "local fallback: " + (rule?.[2] ?? "default") + hint };
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("route-test", {
    description: "Preview a routing decision (sends prompt text to decide.test unless overridden): /route-test <prompt>",
    async handler(args, ctx) {
      if (!args.trim()) return ctx.ui.notify("Try /route-test Diagnose this timeout", "info");
      const { id, thinkingLevel, why } = await choose(args, ctx, ctx.signal);
      ctx.ui.notify(`${why} → ${id} · ${thinkingLevel}`, "info");
    },
  });

  pi.registerVirtualModel({
    provider, id: "smart", name: "Smart (Hindsight + rules)",
    async route(request, ctx) {
      const sticky = request.reason === "retry" ? request.failed : request.previous;
      if ((request.reason === "continuation" || request.reason === "retry") && sticky) {
        return { model: sticky.model, thinkingLevel: sticky.thinkingLevel ?? "medium" };
      }
      const content = request.messages.findLast(m => m.role === "user")?.content ?? "";
      const text = typeof content === "string" ? content : content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n");
      const { id, thinkingLevel } = request.reason === "user" ? await choose(text, ctx, request.signal) : lanes.normal;
      const model = ctx.modelRegistry.find(provider, id);
      if (!model) throw new Error(`Smart router: missing ${provider}/${id}; update lanes in smart-router/index.ts`);
      return { model, thinkingLevel };
    },
  });
}

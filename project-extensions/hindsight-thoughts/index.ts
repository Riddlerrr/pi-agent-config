import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Type } from "typebox";
import type {
  BeforeAgentStartEvent, BeforeAgentStartEventResult, ExtensionAPI, ExtensionContext, ExtensionHandler, SessionCompactEvent,
} from "@earendil-works/pi-coding-agent";
import register, { projectFor } from "./pilot.ts";

// The adapter caches reflection under /tmp by session ID alone. Pi can reuse an ID across projects.
function scopedContext(ctx: ExtensionContext) {
  const id = createHash("sha256").update(ctx.cwd + "\0" + ctx.sessionManager.getSessionId()).digest("hex");
  const sessionManager = Object.create(ctx.sessionManager, { getSessionId: { value: () => id } });
  return Object.create(ctx, { sessionManager: { value: sessionManager } });
}

export default async function (pi: ExtensionAPI) {
  const project = projectFor(process.cwd());
  if (!project) return;
  const thoughts = project.repo === "homelab" && process.env.PI_HINDSIGHT_THOUGHTS === "1";
  const { rate, reflectionPrompt, beforeInjection } = register(pi, project, thoughts);

  // The official adapter otherwise reflects expanded skills/templates, even for ephemeral sessions.
  const path = join(homedir(), ".local/share/homelab-pi-hindsight/.hindsight/coding-agents/dist/pi.js");
  const { default: official } = await import(path);
  const client = Object.create(pi);
  client.on = (name: string, handler: ExtensionHandler<BeforeAgentStartEvent | SessionCompactEvent, BeforeAgentStartEventResult>) => {
    if (name === "session_compact") return pi.on(name, async (event, ctx) => {
      if (ctx.cwd === project.cwd) await handler(event, scopedContext(ctx));
    });
    if (name !== "before_agent_start") return Reflect.apply(pi.on, pi, [name, handler]);
    return pi.on(name, async (event, ctx) => {
      if (ctx.cwd !== project.cwd || event.messageType !== "user") return;
      const prompt = reflectionPrompt(event.prompt);
      if (!prompt) return;
      const scoped = scopedContext(ctx);
      const finish = beforeInjection(scoped.sessionManager.getSessionId());
      const result = await handler({ ...event, prompt }, scoped);
      finish?.();
      return result;
    });
  };
  await official(client);

  if (!thoughts) return;
  pi.registerTool({
    name: "thought_feedback",
    label: "Rate Hindsight advice",
    description: "Rate a delivered Hindsight thought: used if it changed your approach, known if already accounted for, all_clear if irrelevant, outdated if contradicted by evidence. Retry failed ratings only with the original verdict.",
    parameters: Type.Object({
      number: Type.Integer({ minimum: 1 }),
      verdict: Type.Union([Type.Literal("used"), Type.Literal("known"), Type.Literal("all_clear"), Type.Literal("outdated")]),
    }),
    async execute(_id, { number, verdict }) {
      // Do not hold up the agent through queue backlogs or network retries.
      const status = await Promise.race([rate(number, verdict), delay(300, "pending" as const, { ref: false })]);
      const text = {
        confirmed: "Hindsight confirmed this rating.",
        pending: "Rating pending. Check /thoughts before retrying.",
        failed: "Rating not confirmed. Retry with the same number and verdict.",
        full: "Queue full. Rating not sent. Retry later with the same number and verdict.",
        conflict: "A different verdict was already attempted. Check /thoughts.",
        unavailable: "Feedback is off or this thought was not delivered in this session.",
      }[status];
      return { content: [{ type: "text", text }], details: { status, number, verdict } };
    },
  });
}

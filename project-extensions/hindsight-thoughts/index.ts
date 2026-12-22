import { setTimeout as delay } from "node:timers/promises";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import register from "./pilot.ts";

export default function (pi: ExtensionAPI) {
  const rate = register(pi);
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

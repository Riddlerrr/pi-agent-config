import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import register from "./pilot.ts";

export default function (pi: ExtensionAPI) {
  const rate = register(pi);
  pi.registerTool({
    name: "thought_feedback",
    label: "Rate Hindsight advice",
    description: "Rate a delivered Hindsight thought once: used if it changed your approach, known if already accounted for, all_clear if irrelevant, outdated if contradicted by evidence.",
    parameters: Type.Object({
      number: Type.Integer({ minimum: 1 }),
      verdict: Type.Union([Type.Literal("used"), Type.Literal("known"), Type.Literal("all_clear"), Type.Literal("outdated")]),
    }),
    async execute(_id, { number, verdict }) {
      const queued = rate(number, verdict);
      return { content: [{ type: "text", text: queued ? "Rating queued." : "Not an unrated thought in this session." }], details: { queued } };
    },
  });
}

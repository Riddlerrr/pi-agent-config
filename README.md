# pi-agent-config
 Config files for My Pi agent setup

## Setup

Run the following command from the repo directory:

```bash
stow -t ~/.pi/agent .
```

If Stow reports a conflict with the machine-local `skills/omarchy-app` symlink, add `--ignore='omarchy-app$'` to that command.

## Hindsight Thoughts (homelab only)

The trusted homelab `.pi/settings.json` loads `~/workspace/pi-agent-config/project-extensions/hindsight-thoughts/index.ts` alongside Hindsight Coding Agents. Do not install it as a global extension.

In `~/.hindsight/coding-agent.json`, use the self-hosted loopback API, bank `homelab`, `optInOnly: true` and the exact project root in `optInPaths`. Set `retainSessions: false` and `autoInject: "none"` on the official client. It provides the native tools; the project extension handles recording and proactive advice.

- **Do not paste secrets.** Hindsight can send text to a paid provider. The pilot records matched original prompts, assistant text, selected tool names and outcomes, filtered project-relative edit/write paths and edit line counts. It skips unmatched inputs (including ambiguous queued templates), raw tool arguments, results and reasoning.
- Cited advice can arrive on the next model call for the same user request. A new user message discards pending advice. Pi checks the originating turns against the current request and skips notes it cannot verify. Verify document-only notes before relying on them.
- Pi counts advice as delivered and enables feedback only after a successful assistant response (`stop` or `toolUse`). A retry of the same request can receive unconfirmed advice again. The agent can call `thought_feedback` with the note number and `used`, `known`, `all_clear` or `outdated`.
- `/thoughts` shows confirmed ratings, pending counts and failed Thought numbers. Hindsight must return the stored verdict before Pi counts it. Retry failed `thought_feedback` calls with the same number and verdict in the same session segment.
- `/thoughts off` pauses until reload or session change; `/thoughts on` starts a new segment. `--no-session` skips recording and advice. Retries are bounded and in memory; outages, pausing and shutdown can lose pending writes.
- Roll back by removing the project extension from homelab settings, restoring `retainSessions: true` and `autoInject: "reflect"`, and starting a fresh session to avoid replaying earlier text.
- Test: `node --test project-extensions/hindsight-thoughts/thoughts.test.mjs`.

## Smart router

Stow installs `extensions/smart-router/` as a Pi extension. The router reads `HINDSIGHT_API_DECISION_MODEL_API_KEY` from the environment first. If empty or unset, it reads the same key from `~/.pi/agent/hindsight.env` (dotenv format; no need to source it). Keep this file private (`chmod 600`) and outside the Stow repo. Start Pi with `NODE_USE_SYSTEM_CA=1` to trust the installed homelab CA. The router sends up to 4,000 characters of the latest prompt to `https://decide.test/v1/systemone` over Tailscale; if unavailable, it uses local rules.

Select `openai-codex/smart` in `/model`. Use the deep lane for feature planning, bugfix planning, and feature analysis before implementation. Routine implementation and fixes stay in the normal lane. Compare `/route-test Plan a pagination feature` with `/route-test Add pagination`; `hs-decide-1-flash:` indicates a live decision.

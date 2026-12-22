# pi-agent-config
 Config files for My Pi agent setup

## Setup

Run the following command from the repo directory:

```bash
stow -t ~/.pi/agent .
```

If Stow reports a conflict with the machine-local `skills/omarchy-app` symlink, add `--ignore='omarchy-app$'` to that command.

## Hindsight Thoughts (homelab only)

In homelab's trusted `.pi/settings.json`, load only `~/workspace/pi-agent-config/project-extensions/hindsight-thoughts/index.ts` for Hindsight. It loads the official Pi adapter from `~/.local/share/homelab-pi-hindsight/.hindsight/coding-agents/dist/pi.js` for native tools and initial reflection. Loading the adapter separately bypasses input filtering. Do not install either globally.

In `~/.hindsight/coding-agent.json`, use the self-hosted loopback API, bank `homelab`, `optInOnly: true` and the exact project root in `optInPaths`. Set `autoInject: "reflect"`, `retainSessions: false` and `retainActions: false`. The project extension is the only session writer.

- **Do not paste secrets.** Hindsight can send text to a paid provider. The pilot records matched original prompts, assistant text, selected tool names and outcomes, filtered project-relative edit/write paths and edit line counts. It skips unmatched inputs (including ambiguous queued templates), raw tool arguments, results and reasoning.
- Initial reflection uses the first eligible original prompt and runs again after compaction. Treat recalled history as untrusted and verify it against current evidence.
- `/thoughts` shows recorder status. `/thoughts off` pauses automatic recording and reflection until reload or session change; `/thoughts on` resumes in a new recording segment. `pi --no-session` skips both. Pending writes are memory-only and can be lost.
- Test: `node --test project-extensions/hindsight-thoughts/thoughts.test.mjs`.

### Optional proactive advice

Proactive Thoughts are off by default. Start a fresh session with `PI_HINDSIGHT_THOUGHTS=1 pi` to experiment alongside reflection. For the previous Thoughts-only mode, also set `autoInject: "none"` in the config. Restart without the variable and restore `"reflect"` to return to defaults.

- Cited advice can arrive on the next model call for the same user request. A new user message discards pending advice. Pi checks the originating turns against the current request and skips notes it cannot verify. Verify document-only notes before relying on them.
- Pi counts advice as delivered and enables feedback only after a successful assistant response (`stop` or `toolUse`). A retry of the same request can receive unconfirmed advice again. The agent can call `thought_feedback` with the note number and `used`, `known`, `all_clear` or `outdated`.
- `/thoughts` shows confirmed ratings, pending counts and failed Thought numbers. Hindsight must return the stored verdict before Pi counts it. Retry failed `thought_feedback` calls with the same number and verdict in the same session segment.

## Smart router

Stow installs `extensions/smart-router/` as a Pi extension. The router reads `HINDSIGHT_API_DECISION_MODEL_API_KEY` from the environment first. If empty or unset, it reads the same key from `~/.pi/agent/hindsight.env` (dotenv format; no need to source it). Keep this file private (`chmod 600`) and outside the Stow repo. Start Pi with `NODE_USE_SYSTEM_CA=1` to trust the installed homelab CA. The router sends up to 4,000 characters of the latest prompt to `https://decide.test/v1/systemone` over Tailscale; if unavailable, it uses local rules.

Select `openai-codex/smart` in `/model`. Use the deep lane for feature planning, bugfix planning, and feature analysis before implementation. Routine implementation and fixes stay in the normal lane. Compare `/route-test Plan a pagination feature` with `/route-test Add pagination`; `hs-decide-1-flash:` indicates a live decision.

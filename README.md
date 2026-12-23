# pi-agent-config
 Config files for My Pi agent setup

## Setup

Run the following command from the repo directory:

```bash
stow -t ~/.pi/agent .
```

If Stow reports a conflict with the machine-local `skills/omarchy-app` symlink, add `--ignore='omarchy-app$'` to that command.

## Hindsight project memory

Start Pi from a trusted project root. In its local `.pi/settings.json`, load only `~/workspace/pi-agent-config/project-extensions/hindsight-thoughts/index.ts` for Hindsight. It loads the official adapter from `~/.local/share/homelab-pi-hindsight/.hindsight/coding-agents/dist/pi.js`. Loading the adapter separately bypasses filtering. Don't install either globally or commit machine-local settings to shared repos.

In `~/.hindsight/coding-agent.json`, use the self-hosted loopback API with `optInOnly: true`, `resolveWorktrees: false` and absolute roots in `mapPathToBank`, not `optInPaths`. Map `unclass`, `unclass-storefront`, `unclass-claude-plugin` and `unclass-teachers` to `unclass`. Other pairs: `homelab → homelab`, `pi-pets → pi-stick`, `pete → OPEN`. Set `autoInject: "recall"`, `gitIngest: "none"` and disable `autoSeed`, `codebaseSurvey`, `manageBankConfig`, `retainSessions` and `retainActions`. Restart after changes.

- **Do not paste secrets.** Hindsight can use a paid provider. The extension records sessions with `repo:<directory>` tags and selected tool names and outcomes, never raw arguments, results or reasoning.
- Homelab uses filtered original prompts, assistant text and filtered edit/write paths and line counts.
- All product projects use fixed technical topic labels instead of chat text or paths. Use explicit `retain` for sanitized decisions and rationale. Unclass projects share recall but have separate session IDs.
- The Claude plugin and Teachers require a recognized technical topic and engineering wording (e.g. “Fix the plugin manifest” or “Debug pg-boss retries”). Unknown topics skip both recall and recording there. Elsewhere they get generic project recall without recording. Use `pi --no-session` for lesson authoring or lead research; keyword filters cannot infer every intent.
- Pi recalls observations on the first eligible prompt and again after compaction (default budget: 2,000 tokens). Set `pageRefreshEveryTurns: 5` for page reminders every five turns. Verify recalled observations against current evidence. Use `hindsight_reflect` for deeper synthesis.
- `/thoughts` shows the bank, recording policy, queue, retrieval settings, last observed retrieval and reflection outcomes for this recording segment. It checks `hs-decide-1-flash` with a fixed test sentence, not your chat. Ambiguous or missing adapter diagnostics are skipped.
- `/thoughts off` pauses automatic recording and recall until reload or session change; `/thoughts on` resumes in a new recording segment. `pi --no-session` skips both. Pending writes are memory-only and can be lost.
- Test: `node --test project-extensions/hindsight-thoughts/thoughts.test.mjs`.

### Optional proactive advice

Proactive Thoughts are off by default and available only in homelab. Start a fresh session with `PI_HINDSIGHT_THOUGHTS=1 pi` to experiment alongside recall. For the previous Thoughts-only mode, also set `autoInject: "none"` in the config. Restart without the variable and restore `"recall"` to return to defaults.

- Cited advice can arrive on the next model call for the same user request. A new user message discards pending advice. Pi checks the originating turns against the current request and skips notes it cannot verify. Verify document-only notes before relying on them.
- Pi counts advice as delivered and enables feedback only after a successful assistant response (`stop` or `toolUse`). A retry of the same request can receive unconfirmed advice again. The agent can call `thought_feedback` with the note number and `used`, `known`, `all_clear` or `outdated`.
- `/thoughts` shows confirmed ratings, pending counts and failed Thought numbers. Hindsight must return the stored verdict before Pi counts it. Retry failed `thought_feedback` calls with the same number and verdict in the same session segment.

## Smart router

Stow installs `models.json` and `extensions/smart-router/`. Restart Pi 1.11+ after setup. The text-only classifier `hindsight/hs-decide-1-flash` is available to the router and Code Mode (`models.getModelOfType("classifier", "hindsight", "hs-decide-1-flash")`), not as a chat model.

- Requires Node.js 22.18+, Tailscale access to `https://decide.test` and the trusted homelab CA. If needed, start Pi with `NODE_USE_SYSTEM_CA=1`.
- Pi's credential command uses `HINDSIGHT_API_DECISION_MODEL_API_KEY` from the environment, then `~/.pi/agent/hindsight.env` (dotenv, `chmod 600`, outside the repo). Never put the key in `models.json`.
- Select `openai-codex/smart` in `/model`. The router sends up to 4,000 characters of the latest prompt to `decide.test`, falling back to local rules if unavailable. Prefix with `fast:` or `deep:` to skip classification.
- Compare `/route-test Plan a pagination feature` (deep) and `/route-test Add pagination` (normal). `hs-decide-1-flash:` indicates a live decision. Run `node --test extensions/smart-router/router.test.mjs` for offline checks.

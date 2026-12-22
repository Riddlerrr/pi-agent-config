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

In `~/.hindsight/coding-agent.json`, use the self-hosted loopback API, bank `homelab`, `optInOnly: true` and the exact project root in `optInPaths`. Set `retainSessions: false` and `autoInject: "none"` on the official client. It provides the native tools; the project extension records new chat text and delivers cited notes on the next model request. Do not paste secrets. Hindsight may send text to a paid provider.

Use `/thoughts` for counts, `/thoughts off` to pause recording and advice until reload or session change, and `/thoughts on` to start a new segment. `--no-session` skips these hooks. Test: `node --test project-extensions/hindsight-thoughts/thoughts.test.mjs`.

## Smart router

Stow installs `extensions/smart-router/` as a Pi extension. The router reads `HINDSIGHT_API_DECISION_MODEL_API_KEY` from the environment first. If empty or unset, it reads the same key from `~/.pi/agent/hindsight.env` (dotenv format; no need to source it). Keep this file private (`chmod 600`) and outside the Stow repo. Start Pi with `NODE_USE_SYSTEM_CA=1` to trust the installed homelab CA. The router sends up to 4,000 characters of the latest prompt to `https://decide.test/v1/systemone` over Tailscale; if unavailable, it uses local rules.

Select `openai-codex/smart` in `/model`. Use the deep lane for feature planning, bugfix planning, and feature analysis before implementation. Routine implementation and fixes stay in the normal lane. Compare `/route-test Plan a pagination feature` with `/route-test Add pagination`; `hs-decide-1-flash:` indicates a live decision.

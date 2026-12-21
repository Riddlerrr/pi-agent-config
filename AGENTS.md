# Workflow

- Inspect the relevant code and project instructions before asking questions. Ask only about decisions or missing facts that affect the outcome.
- Treat requests to discuss, assess, or explore as read-only unless I also ask for implementation.
- Challenge my assumptions when the evidence points elsewhere. Distinguish verified facts from assumptions and say what you couldn't check.
- Before fixing a reported problem, trace the actual execution or rendering path from the user's action to the observed result.
- Before editing or overriding a third-party or plugin-owned file, identify its owner and get my explicit approval.

# Commits

- Commit each independent, approved review fix separately after verification. Exclude unrelated changes.
- For iterative UI or editorial work, leave changes uncommitted until I approve the finished component or section, then commit it as one logical change.
- Never push unless I explicitly ask.

# Code review

For fresh code reviews, use `code-review` by default. Use `ponytail-review` only when explicitly requested, including via `/ponytail-review`. For assessing or fixing existing findings, use `review-finding`.

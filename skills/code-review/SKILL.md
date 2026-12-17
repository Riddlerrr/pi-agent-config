---
name: code-review
description: Default for reviewing a PR, branch, commit, diff, or local changes. Use for "review this" and fresh code reviews. Report evidence-backed findings without editing. Use review-finding for existing comments or proposed fixes.
---

# Code review

Review only the requested change. Report findings without editing files, committing, or posting to the PR. If no target is named, review staged and unstaged changes and relevant untracked files. If the tree is clean, review the latest commit. State what you reviewed.

## Investigate before reporting

1. Read the diff and the requirements. Compare old and new behavior. Follow changed code into its callers, existing guards, and relevant tests before deciding anything is broken. Only report problems introduced, exposed, or made worse by the change.
2. Check decisions recorded in code and, for a PR, its description and review discussions. Don't raise a settled trade-off again unless you can cite new evidence and explain why it changes the decision. If discussion is unavailable, say so.
3. Trace the real flow. Check permissions, data integrity, error paths, and compatibility where relevant. For concurrent operations, also use `race-conditions`. Try to disprove each concern. Run safe, focused checks when useful.
4. Distinguish what you reproduced, what the code establishes, and what you assume. If a necessary premise is unverified, ask a focused question instead of presenting it as a defect.

## Report

Lead with findings, blockers first. Number them across both groups. Group symptoms with one root cause. Keep each finding short:

- **Title and location** — cite `path:line` and name the behavior, contract, or rule violated.
- **Evidence** — for runtime failures, show the reachable entry point, input or preconditions, sequence of events, and actual versus expected result. For a test gap, name the uncovered behavior and why existing tests miss it.
- **Consequence** — say who is affected, how likely the trigger is under realistic use, how serious the impact is, and whether recovery is safe. State assumptions. Unknown frequency is not evidence of rarity.
- **Recommendation** — suggest the smallest effective change, or explain why to defer and what would justify revisiting it.

**Blocking:** Explain why the demonstrated risk or broken requirement must be addressed before merging. Rare but serious data loss or security failures can qualify.

**Non-blocking:** Include only concrete improvements with a clear benefit that can wait. Omit preferences, hypothetical problems, and unrelated cleanup.

Skip empty groups. If there are no actionable findings, say so. Don't invent work. End with the checks performed, material gaps, and whether any finding blocks merging.

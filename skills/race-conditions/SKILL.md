---
name: race-conditions
description: Use during implementation, code review, or investigation whenever concurrent operations, lost updates, duplicate effects, or a reported race are possible. Supplement the current workflow with concurrency-specific checks.
---

## Establish the race

- Trace both operations through their callers. Check transaction boundaries, isolation, locks, constraints, and idempotency protections before concluding that they can conflict.
- Show a concrete interleaving: who does what, in which order, where the operations overlap, and which invariant breaks. Label a plausible sequence as a hypothesis unless code, reproduction, or logs establish it. An incident report is evidence of a symptom, not proof of its cause.
- Estimate overlap likelihood from actual traffic patterns, competing writers, and the timing window. Say when it's unknown. Assess consequences separately: stale display, temporary error, lost data, persistent inconsistency, or duplicate irreversible effects. Verify whether retrying is safe and sufficient.

## Decide whether to intervene

- A credible risk of serious data loss, corruption, financial harm, or security failure requires a fix even if rare. In review, report it without editing.
- Usually defer rare, recoverable failures or low-impact overwrites, such as two admins changing a cosmetic label. Judge the data at risk, not the user's role. State what would warrant reconsideration. Don't block a review on a deferred hypothesis.
- Avoid speculative locks or retries. For a proposed fix, explain which interleaving it prevents and any remaining risk, contention, retry behavior, migration, or user-visible cost. If the trade-off is unclear, ask before changing concurrency behavior.

For an existing finding or reported incident, also follow `review-finding`. **Wait for the user to choose or explicitly approve the approach before implementing**, even for critical incidents or a single viable fix. “Fix this bug” alone doesn't select an approach. Don't ask again if the user already chose it and the plan hasn't changed.

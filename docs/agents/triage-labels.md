# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## Other labels

| Label                                         | Meaning                                                                                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `P1`, `P2`, `P3`                              | Priority: P1 blocks the current Slice, P2 does not, P3 waits until after 1.0 or a later Slice.                                                                                            |
| `blocked`                                     | Waits on something outside this repo (an upstream release or hook); the issue names it and how to recheck.                                                                                |
| `slice:read`, `slice:write`, `slice:semantic` | The Slice the work belongs to (`docs/adr/0001-port-by-vertical-slices.md`).                                                                                                               |
| `port`                                        | Ports a module of the old server; filed from the "Module port" template.                                                                                                                  |
| `bug`, `enhancement`                          | GitHub defaults: something wrong, something new.                                                                                                                                          |
| `afk`                                         | An agent can finish it unattended once the ticket is approved.                                                                                                                            |
| `hitl`                                        | Needs Artem at a named step: a recording on his Mac, a check in Claude Desktop, a review of eval cases.                                                                                   |
| `app-check`                                   | Acceptance criteria name a Code tab or chat check for Artem; `/triage`, `/to-tickets` set it.                                                                                             |
| `delegated`                                   | A session and a reviewer that agree decide its Deviations (ADR-0068; what waits for Artem: ADR-0069). Artem decides which ticket gets it; no ticket session sets it.                      |
| `delegation-stopped`                          | The brake (ADR-0069: `main` is red, or Artem says stop): while any issue has it, no delegated PR merges. It stands on the issue "Delegated decisions" and comes off only on Artem's word. |

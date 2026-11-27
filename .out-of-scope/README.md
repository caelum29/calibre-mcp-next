# Out of scope

Feature requests this project decided **not** to build, one file per concept, so the reason
outlives the closed issue and a repeat request meets the earlier decision instead of a fresh debate.
The `/triage` skill reads every file here before it evaluates an issue, and writes here when it
closes an **enhancement** as `wontfix` because it is rejected
([format and flow](../.claude/skills/triage/OUT-OF-SCOPE.md)).

What does not belong here:

- Bugs closed as `wontfix`: the closing comment explains them.
- Requests closed because they are **already implemented**: the closing comment points to the code.
- Architecture choices: they are ADRs in [docs/adr/](../docs/adr/README.md). A file here may link one.
- Deferrals ("not now"): leave the issue open, or close it with a reopen condition.

## File shape

`<concept>.md` in kebab-case, named so the concept is recognizable from the name alone:

- `# Concept name`, then one sentence saying what the project does not do.
- `## Why this is out of scope`: a durable reason (scope, a constraint, a decision), not "busy now".
- `## Reopen if` (optional): the evidence that would change the decision.
- `## Prior requests`: every issue that asked for it, `- #N: "title"`. A repeat request is appended here.

To change a decision, delete or rewrite the file; the issue that triggered it goes through normal triage.

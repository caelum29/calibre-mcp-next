# A hook that expands a relayed slash command

The project does not add a `UserPromptSubmit` hook that expands a slash command for a user-only skill
(`implement`, `retro`, `triage`, `to-tickets`) when the command reaches a Remote Control session as thread
text.

## Why this is out of scope

The problem was real once and the cheaper fix already holds.

- **What failed.** A user-only skill (`disable-model-invocation: true`) is refused by the Skill tool when the
  command arrives as text, which is how every command relayed from a cloud thread reaches a Mac session. It
  happened twice before 2026-12-09: session `0cca2116` (`/implement`, #531, 41 minutes lost) and session
  `0fb87d33` (`/triage`, retro 22).
- **What fixed it.** The `run-ticket` skill (#555, PR #559, merged 2026-12-09 20:23 UTC) is model-invocable, and
  the ticket-session brief says "use the run-ticket skill". Retro 25 counted 9 of 9 ticket sessions that loaded it
  through the Skill tool, 0 refusals. A relayed `/retro` or `/triage` that is refused is handled by reading its
  `SKILL.md` and following it, which needs no hook.
- **What a hook would cost.** Whether a relayed Remote Control turn fires `UserPromptSubmit` is not documented
  (checked on code.claude.com/docs/en/hooks, 2026-12-13); the docs list a message another session sends, not a
  relayed one. A typed command reaches that hook as the typed line, so a hook that expands it would expand twice
  unless it can tell typed from relayed. `UserPromptExpansion` fires only for commands the user typed, which
  could tell them apart, but both questions need a probe through a cloud thread (`hitl`), a hook script with a
  test, and a pull of the main checkout before it takes effect.
- **Fix only if hit.** The same stance as the fence-scanner holes of #610: with no failure in the ticket flow
  since 2026-12-09, the probe and hook cost more than the next refusal would.

## Reopen if

- A relayed `/retro`, `/triage`, `/to-tickets` or `/implement` is refused by the Skill tool in a Mac session
  and the session does not recover by reading its `SKILL.md`, once.
- The hooks docs state that a relayed Remote Control turn fires `UserPromptSubmit`, or add a field that tells a
  relayed prompt from a typed one.

## Prior requests

- #556: "Hook expands a relayed slash command for a user-only skill (implement, retro, triage, to-tickets)"

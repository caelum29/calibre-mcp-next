// The whole command a text asks the user to run, ready to paste (ADR-0067). Every text takes it from
// here, so the release of 1.0 changes one function.

/** The commands of the command line. */
export type CommandName = "models download" | "index build";

/** The command `name` for the built entry at `entry`. */
export function wholeCommand(_entry: string, _name: CommandName): string {
  throw new Error("not implemented");
}

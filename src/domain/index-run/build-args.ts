// The arguments of `index build` (ADR-0060, ADR-0066): which Library, which Books of it, and whether to make them again.
import { err, ok, type Result } from "../kernel/result.js";

export interface BuildArgs {
  /** Library ID or display name. */
  library?: string;
  /** `again` without an expression is refused, so it cannot be written here. */
  selection?: { within: string; again: boolean };
}

export type RefusedFlag = { reason: "unknown"; argument: string } | { reason: "no_value"; flag: string };

export type RefusedBuildArgs = RefusedFlag | { reason: "again_alone"; library: string | undefined };

/** The flags that take a value, as `--library books` or `--library=books`. */
const VALUE_FLAGS = ["--library", "--within"] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];

interface TakenFlag {
  flag: ValueFlag;
  value: string;
  /** How many arguments it took. */
  length: number;
}

function valueFlagAt(args: readonly string[], index: number): TakenFlag | undefined {
  const argument = args[index] ?? "";
  const flag = VALUE_FLAGS.find((name) => argument === name || argument.startsWith(`${name}=`));
  if (flag === undefined) return undefined;
  if (argument !== flag) return { flag, value: argument.slice(flag.length + 1), length: 1 };
  const next = args[index + 1] ?? "";
  // the next flag is no value: `--library --again` forgot one
  return next.startsWith("--") ? { flag, value: "", length: 1 } : { flag, value: next, length: 2 };
}

/** Reads what follows `index build`. */
export function parseBuildArgs(args: readonly string[]): Result<BuildArgs, RefusedBuildArgs> {
  const values = new Map<ValueFlag, string>();
  let again = false;
  for (let index = 0; index < args.length;) {
    const taken = valueFlagAt(args, index);
    if (taken) {
      // a blank expression selects every Book, which nobody asks for by writing the flag
      if (taken.value.trim() === "") return err({ reason: "no_value", flag: taken.flag });
      values.set(taken.flag, taken.value);
    } else if (args[index] === "--again") again = true;
    else return err({ reason: "unknown", argument: args[index] ?? "" });
    index += taken?.length ?? 1;
  }
  const library = values.get("--library");
  const within = values.get("--within");
  if (again && within === undefined) return err({ reason: "again_alone", library });
  return ok({
    ...(library !== undefined && { library }),
    ...(within !== undefined && { selection: { within, again } }),
  });
}

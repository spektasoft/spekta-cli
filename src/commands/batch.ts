import { runExpression } from "./batch-execution";
import { renderBatchReport } from "./batch-report";
import { getTokenCount } from "../utils/read-utils";

const HELP_FLAGS = new Set(["-h", "--help"]);
const DEFAULT_ALLOWANCE = 5000;
const MAX_ALLOWANCE = 10000;

function getExpressions(
  args: readonly string[],
): { expressions: string[]; allowance: number } | null {
  if (args.length === 1 && HELP_FLAGS.has(args[0])) return null;
  let allowance = DEFAULT_ALLOWANCE;
  let allowanceSeen = false;
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) {
    if (args[index] === "--") {
      index++;
      break;
    }
    if (args[index] !== "--allowance") {
      throw new Error(
        `Unknown batch option: ${args[index]}. Use -- before a dash-prefixed expression.`,
      );
    }
    if (allowanceSeen)
      throw new Error("batch --allowance may be specified only once");
    allowanceSeen = true;
    const rawAllowance = args[index + 1];
    if (rawAllowance === undefined || !/^\d+$/.test(rawAllowance)) {
      throw new Error(
        "batch --allowance requires an integer from 1 through 10000",
      );
    }
    allowance = Number(rawAllowance);
    if (
      !Number.isSafeInteger(allowance) ||
      allowance < 1 ||
      allowance > MAX_ALLOWANCE
    ) {
      throw new Error("batch --allowance must be from 1 through 10000");
    }
    index += 2;
  }
  const expressions = [...args.slice(index)];
  if (
    expressions.length === 0 ||
    expressions.some((value) => value.trim() === "")
  ) {
    throw new Error("batch requires one or more nonempty command expressions");
  }
  return { expressions, allowance };
}

export async function runBatch(args: string[] = []): Promise<void> {
  let parsed: { expressions: string[]; allowance: number } | null;
  try {
    parsed = getExpressions(args);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\nRun spekta batch --help for usage.\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (parsed === null) {
    process.stdout.write(
      "batch runs ordered shell expressions and publishes a Markdown report.\nUsage: spekta batch [--allowance TOKENS] [--] COMMAND...\nDefault allowance: 5,000 tokens; maximum: 10,000. Oversized and unexecuted commands are marked skipped.\n",
    );
    return;
  }

  const cwd = process.cwd();
  const env = { ...process.env };
  const { expressions, allowance } = parsed;
  const results: import("./batch-report").BatchReportResult[] = [];
  let remaining = allowance;

  try {
    for (const [index, command] of expressions.entries()) {
      if (remaining === 0) {
        results.push({ command, skipped: "not executed" });
        process.stderr.write(
          `[${index + 1}/${expressions.length}] Skipped: not executed\n`,
        );
        continue;
      }
      process.stderr.write(`[${index + 1}/${expressions.length}] ${command}\n`);
      const result = await runExpression(command, { cwd, env });
      const tokens = getTokenCount(result.output, {
        disallowedSpecial: new Set<string>(),
      });
      if (tokens > remaining) {
        results.push({ command, skipped: "allowance exceeded" });
        process.stderr.write(
          `[${index + 1}/${expressions.length}] Skipped: allowance exceeded\n`,
        );
        for (const [laterIndex, laterCommand] of expressions.entries()) {
          if (laterIndex <= index) continue;
          results.push({ command: laterCommand, skipped: "not executed" });
          process.stderr.write(
            `[${laterIndex + 1}/${expressions.length}] Skipped: not executed\n`,
          );
        }
        break;
      }
      remaining -= tokens;
      results.push({ command, ...result });
    }
    process.stdout.write(renderBatchReport(results));
  } catch (error) {
    process.stderr.write(
      `batch failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

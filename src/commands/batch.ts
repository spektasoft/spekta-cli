import { runExpression } from "./batch-execution";
import { renderBatchReport } from "./batch-report";

const HELP_FLAGS = new Set(["-h", "--help"]);

function getExpressions(args: readonly string[]): string[] | null {
  const separated = args[0] === "--";
  const expressions = separated ? args.slice(1) : [...args];
  if (
    !separated &&
    expressions.length === 1 &&
    HELP_FLAGS.has(expressions[0])
  ) {
    return null;
  }
  if (!separated && expressions[0]?.startsWith("-")) {
    throw new Error(
      `Unknown batch option: ${expressions[0]}. Use -- before a dash-prefixed expression.`,
    );
  }
  if (
    expressions.length === 0 ||
    expressions.some((value) => value.trim() === "")
  ) {
    throw new Error("batch requires one or more nonempty command expressions");
  }
  return expressions;
}

export async function runBatch(args: string[] = []): Promise<void> {
  let expressions: string[] | null;
  try {
    expressions = getExpressions(args);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\nRun spekta batch --help for usage.\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (expressions === null) {
    process.stdout.write(
      "batch runs ordered shell expressions and publishes a Markdown report.\nUsage: spekta batch [--] COMMAND...\n",
    );
    return;
  }

  const cwd = process.cwd();
  const env = { ...process.env };
  const results: { command: string; output: string; exitCode: number }[] = [];

  try {
    for (const [index, command] of expressions.entries()) {
      process.stderr.write(`[${index + 1}/${expressions.length}] ${command}\n`);
      results.push({
        command,
        ...(await runExpression(command, { cwd, env })),
      });
    }
    process.stdout.write(renderBatchReport(results));
  } catch (error) {
    process.stderr.write(
      `batch failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

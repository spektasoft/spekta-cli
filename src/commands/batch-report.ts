export interface BatchReportResult {
  command: string;
  output?: string;
  exitCode?: number;
  skipped?: "allowance exceeded" | "not executed";
}

function indentOutput(output: string): string {
  if (output === "") return "";
  return indentLines(output);
}

function indentLines(text: string, indentation = "    "): string {
  return `${indentation}${text.replace(/(\r\n|\r|\n)/g, `$1${indentation}`)}`;
}

function commandFence(command: string): string {
  const runs = command.match(/`+/g) ?? [];
  const longestRun = runs.reduce(
    (longest, run) => Math.max(longest, run.length),
    0,
  );
  return "`".repeat(Math.max(3, longestRun + 1));
}

function renderCommandLabel(label: string, command: string): string {
  if (!/(\r\n|\r|\n)/.test(command)) return `${label}: ${command}`;
  const fence = commandFence(command);
  return `${label}:\n\n${fence}\n${command}\n${fence}`;
}

export function renderBatchReport(
  results: readonly BatchReportResult[],
): string {
  const manifest = [
    "## Manifest",
    ...results.map(
      ({ command, exitCode, skipped }, index) =>
        `- Result ${index + 1} (${skipped ? `Skipped: ${skipped}` : `Exit: ${exitCode}`}):${/(\r\n|\r|\n)/.test(command) ? `\n\n${indentLines(command, "      ")}` : ` ${command}`}`,
    ),
  ].join("\n");

  const sections = results.flatMap(
    ({ command, output, exitCode, skipped }, index) => {
      if (skipped) return [];
      const body = indentOutput(output ?? "");
      return [
        `## Result ${index + 1}`,
        renderCommandLabel("Command", command),
        "",
        body,
        "",
        `Exit: ${exitCode}`,
      ].join("\n");
    },
  );

  return [manifest, ...sections].join("\n\n");
}

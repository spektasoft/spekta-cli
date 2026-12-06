import { runMcpServer } from "../api/mcp-server";
import { runCommit } from "../commands/commit";
import { runPromptRunner } from "../commands/prompt";
import { runCommitRange } from "../commands/commit-range";
import { runRg } from "../commands/rg";
import { runPr } from "../commands/pr";
import {
  runRead,
  parseReadRequests,
  readUsageFailure,
  resolveReadAllowance,
  splitReadArgs,
} from "../commands/read";
import { getOutcomeText } from "../core/operation-outcome";
import { runReadInteractive } from "../commands/read-interactive";
import { runRepl } from "../commands/repl";
import { runReplace } from "../commands/replace";
import { runReview } from "../commands/review";
import { runSummarize } from "../commands/summarize";
import { runSync } from "../commands/sync";
import { runWrite } from "../commands/write";
import { runDiagnostic } from "../commands/diagnostic";
import { runDiagnosticInteractive } from "../commands/diagnostic-interactive";
import { runWorkspaceReview } from "../commands/workspace-review";
import { runRtkProxy } from "../commands/proxy";
import { searchableSelect } from "../ui/ui";
import {
  runCodexSetup,
  runCodexStatus,
  runCodexUninstall,
} from "../commands/codex-setup";
import { runBatch } from "../commands/batch";

export interface CommandDefinition {
  name: string;
  run: (args?: string[]) => Promise<void>;
  hidden?: boolean;
}

export const COMMANDS: Record<string, CommandDefinition> = {
  batch: {
    name: "Run Shell Expressions",
    run: runBatch,
    hidden: true,
  },
  commit: {
    name: "Generate Commit Message",
    run: runCommit,
  },
  repl: {
    name: "Start Refactoring REPL",
    run: runRepl,
  },
  prompt: {
    name: "Run Composable Prompt",
    run: async (args?: string[]) => {
      await runPromptRunner(args || []);
    },
  },
  review: {
    name: "Run Git Review",
    run: runReview,
  },
  "workspace-review": {
    name: "Review Workspace Changes",
    run: runWorkspaceReview,
  },
  read: {
    name: "Read Files",
    run: async (args?: string[]) => {
      const parsed = splitReadArgs(args || []);
      if (
        parsed.operands.length === 0 &&
        !parsed.overview &&
        parsed.allowance === undefined &&
        parsed.expectedVersion === undefined &&
        !parsed.malformed
      ) {
        await runReadInteractive();
        return;
      }
      let requests;
      try {
        if (parsed.malformed) throw new Error("Invalid read options");
        requests = parseReadRequests(parsed.operands);
      } catch {
        process.stdout.write(getOutcomeText(readUsageFailure()));
        process.exitCode = 1;
        return;
      }
      const resolved = resolveReadAllowance(parsed.allowance);
      if (resolved.failure) {
        process.stdout.write(getOutcomeText(resolved.failure));
        process.exitCode = 1;
        return;
      }
      await runRead(requests, {
        save: parsed.save,
        allowance: resolved.allowance,
        expectedVersion: parsed.expectedVersion,
        overview: parsed.overview,
      });
    },
  },
  rg: {
    name: "Search Project (ripgrep)",
    run: runRg,
  },
  diagnostic: {
    name: "Run Diagnostics",
    run: async (args?: string[]) => {
      const safeArgs = args || [];
      if (safeArgs.includes("--interactive")) {
        await runDiagnosticInteractive();
        return;
      }
      await runDiagnostic(safeArgs);
    },
  },
  pr: {
    name: "Generate PR Message",
    run: runPr,
  },
  "commit-range": {
    name: "Generate Commit Message from Range",
    run: runCommitRange,
  },
  summarize: {
    name: "Generate Summary from Commit Range",
    run: runSummarize,
  },
  sync: {
    name: "Sync Free Models",
    run: runSync,
  },
  replace: {
    name: "Replace Code in File",
    run: runReplace,
    hidden: true,
  },
  write: {
    name: "Write New File (agent tool)",
    run: runWrite,
    hidden: true,
  },
  mcp: {
    name: "Start the MCP Server",
    run: runMcpServer,
    hidden: true,
  },
  setup: {
    name: "Preview Codex Setup",
    run: runCodexSetup,
    hidden: true,
  },
  uninstall: {
    name: "Uninstall Codex Integration",
    run: runCodexUninstall,
    hidden: true,
  },
  status: {
    name: "Show Codex Integration Status",
    run: runCodexStatus,
    hidden: true,
  },
};

export async function dispatchCommand(
  commandArg: string,
  args: string[],
): Promise<void> {
  if (commandArg === "grep") {
    process.stderr.write(
      "The 'grep' command was removed. Use 'spekta rg' instead.\n",
    );
    process.exitCode = 1;
    return;
  }
  const command = COMMANDS[commandArg];

  if (command) {
    await command.run(args);
    return;
  }

  await runRtkProxy(commandArg, args);
}

export async function runInteractiveMenu(): Promise<void> {
  const choices = Object.entries(COMMANDS)
    .filter(([, definition]) => !definition.hidden)
    .map(([key, definition]) => ({
      name: definition.name,
      value: key,
    }));

  const action = await searchableSelect<string>("What would you like to do?", [
    ...choices,
    { name: "Exit", value: "exit" },
  ]);

  if (action === "exit" || !COMMANDS[action]) {
    return;
  }

  if (action === "commit" || action === "diagnostic") {
    await COMMANDS[action].run(["--interactive"]);
    return;
  }

  await COMMANDS[action].run();
}

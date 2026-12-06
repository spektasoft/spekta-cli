import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { getTokenCount } from "../utils/read-utils";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
let tempRoot: string;
let entry: string;
const windows = process.platform === "win32";

function invokeBatch(
  cwd: string,
  args: string[],
  tempDir = tempRoot,
  interruptPreload?: string,
) {
  const nodeArgs = interruptPreload ? ["--require", interruptPreload] : [];
  return execa(process.execPath, [...nodeArgs, entry, "batch", ...args], {
    cwd,
    env: {
      ...process.env,
      SPEKTA_HOME_OVERRIDE: path.join(tempRoot, "home"),
      SPEKTA_NO_EDITOR: "1",
      TMPDIR: tempDir,
      TEMP: tempDir,
      TMP: tempDir,
    },
    ipc: interruptPreload !== undefined,
    reject: false,
    stripFinalNewline: false,
  });
}

async function invoke(cwd: string, args: string[]) {
  return execa(process.execPath, [entry, ...args], {
    cwd,
    env: {
      ...process.env,
      SPEKTA_HOME_OVERRIDE: path.join(tempRoot, "home"),
      SPEKTA_NO_EDITOR: "1",
    },
    reject: false,
  });
}

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "spekta-batch-"));
  const buildDir = path.join(tempRoot, "build");
  await execa(
    process.execPath,
    [
      path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--configLoader",
      "native",
      "--outDir",
      buildDir,
    ],
    { cwd: projectRoot },
  );
  await fs.symlink(
    path.join(projectRoot, "node_modules"),
    path.join(buildDir, "node_modules"),
    windows ? "junction" : "dir",
  );
  entry = path.join(buildDir, "index.js");
}, 30000);

afterAll(async () => {
  if (tempRoot) await fs.remove(tempRoot);
});

describe("batch CLI", () => {
  it("shows command help without starting a child", async () => {
    const rootHelp = await invoke(tempRoot, ["--help"]);
    expect(rootHelp.exitCode).toBe(0);
    expect(rootHelp.stdout).toMatch(/batch\s+Run Shell Expressions/);
    expect(rootHelp.stdout).toContain("Batch quick start:");
    expect(rootHelp.stdout).toContain("exits 130");

    const result = await invokeBatch(tempRoot, ["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "Usage: spekta batch [--temp] [--allowance TOKENS] [--] COMMAND...",
    );
    expect(result.stdout).toContain("caller owns cleanup of the file and directory");
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("Bash; Windows runs PowerShell");
    expect(result.stdout).toContain("The default is 5,000 tokens");
    expect(result.stdout).toContain("exits 130");
    expect(result.stdout).toContain("Get-ChildItem | Select-Object -First 5");
  });
});

describe.skipIf(windows)("Bash batch CLI", () => {
  it("validates every expression before allowing side effects", async () => {
    const marker = path.join(tempRoot, "should-not-exist");
    const result = await invokeBatch(tempRoot, [
      `touch ${JSON.stringify(marker)}`,
      "",
    ]);
    expect(result.exitCode).toBe(1);
    expect(await fs.pathExists(marker)).toBe(false);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("nonempty command expressions");
  });

  it("saves the same report to a unique temporary Markdown path", async () => {
    const args = ["printf 'hello\\n'", "exit 7"];
    const direct = await invokeBatch(tempRoot, args);
    expect(direct.exitCode).toBe(0);
    expect(direct.stdout).toContain("## Manifest");
    expect(direct.stderr).toContain("[1/2]");

    const paths = [];
    for (const flags of [["--temp"], ["--allowance", "5000", "--temp"]]) {
      const saved = await invokeBatch(tempRoot, [...flags, ...args]);
      expect(saved.exitCode).toBe(0);
      expect(saved.stdout).toMatch(/^Output: [^\n]+\.md\n$/);
      expect(saved.stderr).toBe(direct.stderr);
      const reportPath = saved.stdout.slice("Output: ".length, -1);
      expect(path.isAbsolute(reportPath)).toBe(true);
      expect(path.dirname(path.dirname(reportPath))).toBe(tempRoot);
      expect(await fs.readFile(reportPath, "utf8")).toBe(direct.stdout);
      paths.push(reportPath);
    }
    expect(paths[0]).not.toBe(paths[1]);
  });

  it("saves a budget-stopped report when --temp and --allowance are combined", async () => {
    const discarded = "DISCARDED_BATCH_OUTPUT";
    const laterMarker = path.join(tempRoot, "after-temp-budget-stop");
    const saved = await invokeBatch(tempRoot, [
      "--temp",
      "--allowance",
      "1",
      `printf %s ${JSON.stringify(discarded)}`,
      `touch ${JSON.stringify(laterMarker)}`,
    ]);

    expect(saved.exitCode).toBe(0);
    expect(saved.stdout).toMatch(/^Output: [^\n]+\.md\n$/);
    expect(saved.stderr).toContain("Skipped: allowance exceeded");
    expect(saved.stderr).toContain("Skipped: not executed");
    expect(await fs.pathExists(laterMarker)).toBe(false);

    const reportPath = saved.stdout.slice("Output: ".length, -1);
    const report = await fs.readFile(reportPath, "utf8");
    expect(report).toContain("Skipped: allowance exceeded");
    expect(report).toContain("Skipped: not executed");
    expect(report).not.toContain("\n\n## Result 1\n");
    expect(report).not.toContain(`    ${discarded}`);
  });

  it("reports a temporary delivery failure without printing a path", async () => {
    const missingTempDir = path.join(tempRoot, "missing-temp-dir");
    const result = await invokeBatch(
      tempRoot,
      ["--temp", "printf hello"],
      missingTempDir,
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("[1/1] printf hello");
    expect(result.stderr).toContain("batch failed:");
    expect(await fs.pathExists(missingTempDir)).toBe(false);
  });

  it("runs literal expressions sequentially and publishes one report", async () => {
    const workspace = path.join(tempRoot, "workspace");
    await fs.ensureDir(workspace);
    await fs.writeFile(path.join(workspace, "nested.txt"), "NESTED SPEKTA\n");
    const touchTarget = path.join(workspace, "visible.txt");
    const first = `cd /; export BATCH_PRIVATE=value; touch ${JSON.stringify(touchTarget)}; printf 'FIRST\\n'; printf 'STDERR\\n' >&2; exit 7`;
    const second = `pwd; test -f ${JSON.stringify(touchTarget)} && printf 'VISIBLE\\n'; printf '%s' "\${BATCH_PRIVATE-unset}"`;
    const nested = `${JSON.stringify(process.execPath)} ${JSON.stringify(entry)} read nested.txt`;
    const result = await invokeBatch(workspace, [first, second, nested, ":"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("## Manifest");
    expect(result.stdout).toContain(`- Result 1 (Exit: 7): ${first}`);
    const firstResult = result.stdout
      .split("## Result 1\n")[1]
      .split("## Result 2\n")[0];
    expect(firstResult).toContain("    FIRST");
    expect(firstResult).toContain("    STDERR");
    const secondResult = result.stdout
      .split("## Result 2\n")[1]
      .split("## Result 3\n")[0];
    expect(secondResult).toContain(`    ${workspace}`);
    expect(secondResult).toContain("    VISIBLE");
    expect(secondResult).toContain("    unset");
    expect(result.stdout).toContain("NESTED SPEKTA");
    expect(result.stdout).toContain(`- Result 2 (Exit: 0): ${second}`);
    expect(result.stdout).toContain("## Result 4");
    expect(result.stderr).toContain(`[1/4] ${first}`);
    expect(result.stderr).toContain(`[4/4] :`);
    expect(result.stderr).not.toContain("NESTED SPEKTA");
  }, 30000);

  it("preserves a leading separator and help-like child expressions", async () => {
    const result = await invokeBatch(tempRoot, ["--", "--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Command: --help");
    expect(result.stdout).toContain("Exit: 127");
    expect(result.stdout).not.toContain("Usage: spekta batch");
    expect(result.stderr).toContain("[1/1] --help");

    const marker = path.join(tempRoot, "unknown-option-side-effect");
    const unknownOption = await invokeBatch(tempRoot, [
      "--bogus",
      `touch ${JSON.stringify(marker)}`,
    ]);
    expect(unknownOption.exitCode).toBe(1);
    expect(unknownOption.stdout).toBe("");
    expect(unknownOption.stderr).toContain("Unknown batch option: --bogus");
    expect(await fs.pathExists(marker)).toBe(false);

    const trailingHelp = await invokeBatch(tempRoot, [
      "printf first",
      "--help",
    ]);
    expect(trailingHelp.exitCode).toBe(0);
    expect(trailingHelp.stdout).toContain("## Result 2");
    expect(trailingHelp.stdout).toContain("Command: --help");
    expect(trailingHelp.stdout).not.toContain("Usage: spekta batch");
    expect(trailingHelp.stderr).toContain("[2/2] --help");
  });

  it("documents the default allowance and validates explicit limits before execution", async () => {
    const help = await invokeBatch(tempRoot, ["--help"]);
    expect(help.stdout).toMatch(/allowance/i);
    expect(help.stdout).toContain("5,000");

    const marker = path.join(tempRoot, "invalid-allowance-side-effect");
    for (const allowance of [undefined, "", "1.5", "0", "-1", "10001"]) {
      const args = [
        ...(allowance === undefined
          ? ["--allowance"]
          : ["--allowance", allowance]),
        `touch ${JSON.stringify(marker)}`,
      ];
      const result = await invokeBatch(tempRoot, args);
      expect(result.exitCode, `allowance ${String(allowance)}`).toBe(1);
      expect(result.stdout).toBe("");
      expect(await fs.pathExists(marker)).toBe(false);
    }

    const defaultFit = "a".repeat(40000);
    expect(getTokenCount(defaultFit)).toBe(5000);
    const defaultFitResult = await invokeBatch(tempRoot, [
      `printf %s ${JSON.stringify(defaultFit)}`,
    ]);
    expect(defaultFitResult.exitCode).toBe(0);
    expect(defaultFitResult.stdout).toContain(`\n    ${defaultFit}`);

    const defaultOver = "a".repeat(40001);
    expect(getTokenCount(defaultOver)).toBe(5001);
    const defaultOverResult = await invokeBatch(tempRoot, [
      `printf %s ${JSON.stringify(defaultOver)}`,
    ]);
    expect(defaultOverResult.exitCode).toBe(0);
    expect(defaultOverResult.stdout).toContain("Skipped: allowance exceeded");
    expect(defaultOverResult.stdout).not.toContain(`\n    ${defaultOver}`);

    const ceilingFit = "a".repeat(80000);
    expect(getTokenCount(ceilingFit)).toBe(10000);
    const ceiling = await invokeBatch(tempRoot, [
      "--allowance",
      "10000",
      `printf %s ${JSON.stringify(ceilingFit)}`,
    ]);
    expect(ceiling.exitCode).toBe(0);
    expect(ceiling.stdout).toContain(`\n    ${ceilingFit}`);
  }, 30000);

  it("accepts exact-fit output and excludes report metadata and progress from the allowance", async () => {
    const payload = "four token test";
    const allowance = getTokenCount(payload);
    const command = `printf %s ${JSON.stringify(payload)}`;
    const result = await invokeBatch(tempRoot, [
      "--allowance",
      String(allowance),
      command,
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("## Manifest");
    expect(result.stdout).toContain("## Result 1");
    expect(result.stdout).toContain(`    ${payload}`);
    expect(result.stderr).toContain(`[1/1] ${command}`);
  });

  it("withholds combined stdout and stderr after an accepted result and stops later commands", async () => {
    const executedMarker = path.join(tempRoot, "oversized-command-ran");
    const laterMarker = path.join(tempRoot, "after-exceeded-budget");
    const acceptedOutput = "prefix";
    const remaining = 15;
    const stdoutOutput = "A".repeat(60);
    const stderrOutput = "B".repeat(60);
    expect(getTokenCount(stdoutOutput)).toBeLessThanOrEqual(remaining);
    expect(getTokenCount(stderrOutput)).toBeLessThanOrEqual(remaining);
    expect(getTokenCount(stdoutOutput + stderrOutput)).toBeGreaterThan(
      remaining,
    );
    expect(getTokenCount(stderrOutput + stdoutOutput)).toBeGreaterThan(
      remaining,
    );
    const allowance = getTokenCount(acceptedOutput) + remaining;
    const oversized = `printf %s ${JSON.stringify(stdoutOutput)}; printf %s ${JSON.stringify(stderrOutput)} >&2; touch ${JSON.stringify(executedMarker)}; exit 9`;
    const later = `touch ${JSON.stringify(laterMarker)}`;
    const result = await invokeBatch(tempRoot, [
      "--allowance",
      String(allowance),
      `printf %s ${JSON.stringify(acceptedOutput)}`,
      oversized,
      later,
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      `- Result 2 (Skipped: allowance exceeded): ${oversized}`,
    );
    expect(result.stdout).toContain(
      `- Result 3 (Skipped: not executed): ${later}`,
    );
    expect(result.stdout).toContain(`    ${acceptedOutput}`);
    expect(result.stdout).not.toContain(`    ${stdoutOutput}`);
    expect(result.stdout).not.toContain(`    ${stderrOutput}`);
    expect(result.stdout).not.toContain("\n\n## Result 2\n");
    expect(result.stdout).not.toContain("\n\n## Result 3\n");
    expect(result.stderr).toContain("Skipped: allowance exceeded");
    expect(result.stderr).toContain("Skipped: not executed");
    expect(await fs.pathExists(executedMarker)).toBe(true);
    expect(await fs.pathExists(laterMarker)).toBe(false);
  });

  it("counts literal tokenizer special-token spellings as ordinary child output", async () => {
    const literal = "<|endoftext|>";
    expect(
      getTokenCount(literal, { disallowedSpecial: new Set<string>() }),
    ).toBe(7);
    const tooSmall = await invokeBatch(tempRoot, [
      "--allowance",
      "6",
      `printf %s ${JSON.stringify(literal)}`,
    ]);

    expect(tooSmall.exitCode).toBe(0);
    expect(tooSmall.stdout).toContain("Skipped: allowance exceeded");
    expect(tooSmall.stdout).not.toContain(`\n    ${literal}`);

    const allowance =
      getTokenCount(literal, { disallowedSpecial: new Set<string>() }) +
      getTokenCount("later") +
      1;
    const result = await invokeBatch(tempRoot, [
      "--allowance",
      String(allowance),
      `printf %s ${JSON.stringify(literal)}`,
      "printf later",
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`    ${literal}`);
    expect(result.stdout).toContain("## Result 2");
    expect(result.stdout).toContain("    later");
  });

  it("stops after exact fit, accepts empty output at a positive allowance, and charges failed-child output", async () => {
    const zeroRemainingMarker = path.join(tempRoot, "zero-budget-next-command");
    const exact = "printf %s 'four token test'";
    const exactResult = await invokeBatch(tempRoot, [
      "--allowance",
      String(getTokenCount("four token test")),
      exact,
      `touch ${JSON.stringify(zeroRemainingMarker)}`,
    ]);
    expect(exactResult.exitCode).toBe(0);
    expect(exactResult.stdout).toContain("Skipped: not executed");
    expect(await fs.pathExists(zeroRemainingMarker)).toBe(false);

    const emptyMarker = path.join(tempRoot, "after-empty-output");
    const emptyResult = await invokeBatch(tempRoot, [
      "--allowance",
      "1",
      ":",
      `touch ${JSON.stringify(emptyMarker)}`,
    ]);
    expect(emptyResult.exitCode).toBe(0);
    expect(emptyResult.stdout).toContain("## Result 2");
    expect(await fs.pathExists(emptyMarker)).toBe(true);

    const failure = "printf %s 'failure output'; exit 9";
    const failedResult = await invokeBatch(tempRoot, [
      "--allowance",
      String(getTokenCount("failure output")),
      failure,
    ]);
    expect(failedResult.exitCode).toBe(0);
    expect(failedResult.stdout).toContain("Exit: 9");
    expect(failedResult.stdout).toContain("    failure output");
  });
});

function powerShellQuote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

it.runIf(windows)(
  "runs native PowerShell and Windows command shims",
  async () => {
    const workspace = path.join(tempRoot, "workspace with spaces");
    await fs.ensureDir(workspace);
    await fs.writeFile(path.join(workspace, "nested.txt"), "NESTED SPEKTA\n");
    await fs.writeFile(
      path.join(workspace, "spekta.cmd"),
      `@echo off\r\n"${process.execPath}" "${entry}" %*\r\n`,
    );
    const script = path.join(workspace, "native args.cjs");
    await fs.writeFile(script, "console.log(process.argv.slice(2).join('|'));");
    const first = `$env:SPEKTA_NO_EDITOR = 'changed'; Set-Location ..; Write-Output '雪 "nested" and ''single''' | ForEach-Object { "$_" } > ${powerShellQuote(path.join(workspace, "redirected file.txt"))}; exit 7`;
    const second =
      "$PWD.Path; $env:SPEKTA_NO_EDITOR; Get-Content 'redirected file.txt'";
    const native = `& ${powerShellQuote(process.execPath)} ${powerShellQuote(script)} 'space value' 'a''b' '雪'`;
    const shim = "& '.\\spekta.cmd' read nested.txt";
    const args = [first, second, native, shim];
    const result = await invokeBatch(workspace, args);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`- Result 1 (Exit: 7): ${first}`);
    expect(result.stdout).toContain(`- Result 2 (Exit: 0): ${second}`);
    expect(result.stdout).toContain(`    ${workspace}\r\n    1`);
    expect(result.stdout).toContain(`    雪 "nested" and 'single'`);
    expect(result.stdout).toContain("    space value|a'b|雪");
    expect(result.stdout).toContain("    NESTED SPEKTA");
    expect(result.stderr).toContain(`[4/4] ${shim}`);

    const saved = await invokeBatch(workspace, ["--temp", ...args]);
    expect(saved.exitCode).toBe(0);
    expect(saved.stdout).toMatch(/^Output: [^\n]+\.md\n$/);
    expect(
      await fs.readFile(saved.stdout.slice("Output: ".length, -1), "utf8"),
    ).toBe(result.stdout);
  },
  30000,
);

async function waitUntil(check: () => boolean | Promise<boolean>) {
  for (let remaining = 500; remaining > 0; remaining--) {
    if (await check()) return;
    await delay(20);
  }
  throw new Error("Timed out waiting for the batch cancellation fixture");
}

async function isRunning(pid: number) {
  try {
    if (process.platform === "linux") {
      const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8");
      return stat[stat.lastIndexOf(")") + 2] !== "Z";
    }
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (
      ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")
    ) {
      return false;
    }
    throw error;
  }
}

it.each([false, true])(
  "interrupts an active tree (temp: %s)",
  async (temp) => {
    const workspace = await fs.mkdtemp(
      path.join(tempRoot, "cancel with spaces-"),
    );
    const script = path.join(workspace, "worker.cjs");
    await fs.writeFile(
      script,
      `const fs = require('node:fs');
fs.writeFileSync('ready.tmp', JSON.stringify([process.pid, process.ppid]));
fs.renameSync('ready.tmp', 'ready');
setInterval(() => {
  if (fs.existsSync('cleanup')) process.exit(0);
}, 20);
setTimeout(() => process.exit(0), 15000).unref();`,
    );
    const preload = windows ? path.join(workspace, "interrupt.cjs") : undefined;
    if (preload) {
      // Windows Node emulates kill("SIGINT") as termination. Inject the event in
      // the CLI process while running the real PowerShell and child cleanup.
      await fs.writeFile(
        preload,
        "process.once('message', () => { process.disconnect(); process.emit('SIGINT'); });",
      );
    }
    const active = windows
      ? `& ${powerShellQuote(process.execPath)} ${powerShellQuote(script)}; exit $LASTEXITCODE`
      : `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}; exit $?`;
    const first = windows ? "Write-Output first" : "printf first";
    const later = windows ? "New-Item later" : "touch later";
    const flags = temp ? ["--temp"] : [];
    const child = invokeBatch(
      workspace,
      [...flags, first, active, later],
      workspace,
      preload,
    );
    try {
      await waitUntil(() => fs.pathExists(path.join(workspace, "ready")));
      const [workerPid, shellPid] = JSON.parse(
        await fs.readFile(path.join(workspace, "ready"), "utf8"),
      ) as [number, number];
      if (windows) child.nodeChildProcess.send("interrupt");
      else child.kill("SIGINT");

      const result = await child;
      expect(result.exitCode).toBe(130);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("[2/3]");
      expect(result.stderr).not.toContain("[3/3]");
      expect(await fs.pathExists(path.join(workspace, "later"))).toBe(false);
      expect(
        (await fs.readdir(workspace)).filter((name) =>
          name.startsWith("spekta-batch-"),
        ),
      ).toEqual([]);
      await waitUntil(
        async () =>
          !(await isRunning(workerPid)) && !(await isRunning(shellPid)),
      );
    } finally {
      await fs.writeFile(path.join(workspace, "cleanup"), "");
      if (child.nodeChildProcess.connected) child.nodeChildProcess.disconnect();
      await child;
    }
  },
  30000,
);

it("cleans up a temporary report if interrupted during the write", async () => {
  const workspace = await fs.mkdtemp(path.join(tempRoot, "cancel-write-"));
  const preload = path.join(workspace, "interrupt.cjs");
  await fs.writeFile(
    preload,
    `const fs = require('node:fs/promises');
const writeFile = fs.writeFile;
fs.writeFile = async function (file, data, options) {
  if (require('node:path').basename(file) !== 'report.md') {
    return writeFile(file, data, options);
  }
  await writeFile(file, data.slice(0, 10), options);
  process.emit('SIGINT');
  options.signal.throwIfAborted();
};
require('node:module').syncBuiltinESMExports();`,
  );
  const command = windows ? "Write-Output hello" : "printf hello";
  const result = await invokeBatch(
    workspace,
    ["--temp", command],
    workspace,
    preload,
  );

  expect(result.exitCode).toBe(130);
  expect(result.stdout).toBe("");
  expect(await fs.readdir(workspace)).toEqual(["interrupt.cjs"]);
});

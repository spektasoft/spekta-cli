import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
let tempRoot: string;
let entry: string;

async function invokeBatch(cwd: string, args: string[]) {
  return execa(process.execPath, [entry, "batch", ...args], {
    cwd,
    env: {
      ...process.env,
      SPEKTA_HOME_OVERRIDE: path.join(tempRoot, "home"),
      SPEKTA_NO_EDITOR: "1",
    },
    reject: false,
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

describe.skipIf(process.platform === "win32")("batch CLI", () => {
  beforeAll(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "spekta-batch-"));
    const buildDir = path.join(tempRoot, "build");
    await execa(
      "npm",
      ["run", "build", "--", "--configLoader", "native", "--outDir", buildDir],
      { cwd: projectRoot },
    );
    await fs.symlink(
      path.join(projectRoot, "node_modules"),
      path.join(buildDir, "node_modules"),
      "dir",
    );
    entry = path.join(buildDir, "index.js");
  }, 30000);

  afterAll(async () => {
    if (tempRoot) await fs.remove(tempRoot);
  });

  it("shows command help without starting a child", async () => {
    const rootHelp = await invoke(tempRoot, ["--help"]);
    expect(rootHelp.exitCode).toBe(0);
    expect(rootHelp.stdout).toMatch(/batch\s+Run Shell Expressions/);

    const result = await invokeBatch(tempRoot, ["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: spekta batch [--] COMMAND...");
    expect(result.stderr).toBe("");
  });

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
});

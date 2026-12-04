import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { runExpression } from "./batch-execution";

const windows = process.platform === "win32";

describe("runExpression", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function createDirectory(): string {
    const directory = mkdtempSync(path.join(os.tmpdir(), "spekta-batch-"));
    directories.push(directory);
    return directory;
  }

  it("closes stdin so commands observe EOF", async () => {
    await expect(
      runExpression(
        windows ? "[Console]::Write([Console]::In.ReadToEnd())" : "cat",
        {
          cwd: process.cwd(),
          env: process.env,
        },
      ),
    ).resolves.toEqual({
      output: "",
      exitCode: 0,
    });
  });

  it.skipIf(windows)(
    "passes expressions unchanged to Bash, including redirects",
    async () => {
      const cwd = createDirectory();
      const expression =
        "printf 'redirected\\n' > result.txt; cat < result.txt";

      await expect(
        runExpression(expression, { cwd, env: process.env }),
      ).resolves.toEqual({
        output: "redirected\n",
        exitCode: 0,
      });
      expect(readFileSync(path.join(cwd, "result.txt"), "utf8")).toBe(
        "redirected\n",
      );
    },
  );

  it.skipIf(windows)(
    "passes a dash-prefixed expression after Bash's option separator",
    async () => {
      const result = await runExpression("--help", {
        cwd: process.cwd(),
        env: process.env,
      });

      expect(result.exitCode).toBe(127);
      expect(result.output).toContain("--help: command not found");
    },
  );

  it.skipIf(windows)("starts a fresh Bash shell for every call", async () => {
    const options = { cwd: process.cwd(), env: process.env };

    await expect(
      runExpression("export BATCH_TEST_VALUE=changed", options),
    ).resolves.toMatchObject({
      exitCode: 0,
    });
    await expect(
      runExpression("printf '%s' \"${BATCH_TEST_VALUE-unset}\"", options),
    ).resolves.toEqual({
      output: "unset",
      exitCode: 0,
    });
  });

  it.skipIf(windows)(
    "captures combined output without trimming whitespace",
    async () => {
      const result = await runExpression(
        "printf '\\342'; printf ' err\\t' >&2; printf '\\202\\254'",
        { cwd: process.cwd(), env: process.env },
      );

      expect(result.exitCode).toBe(0);
      expect(["€ err\t", " err\t€"]).toContain(result.output);
    },
  );

  it.skipIf(windows)(
    "preserves the order of alternating stdout and stderr writes",
    async () => {
      await expect(
        runExpression(
          "printf 'out 1'; sleep 0.02; printf ' err\\t' >&2; sleep 0.02; printf 'out 2 '",
          { cwd: process.cwd(), env: process.env },
        ),
      ).resolves.toEqual({ output: "out 1 err\tout 2 ", exitCode: 0 });
    },
  );

  it("returns nonzero shell exits without rejecting", async () => {
    await expect(
      runExpression(
        windows
          ? "[Console]::WriteLine('failure'); exit 7"
          : "printf 'failure\\n'; exit 7",
        {
          cwd: process.cwd(),
          env: process.env,
        },
      ),
    ).resolves.toEqual({
      output: windows ? "failure\r\n" : "failure\n",
      exitCode: 7,
    });
  });

  it.runIf(windows)(
    "suppresses PowerShell startup progress records",
    async () => {
      await expect(
        runExpression("Write-Output first", {
          cwd: process.cwd(),
          env: process.env,
        }),
      ).resolves.toEqual({ output: "first\r\n", exitCode: 0 });

      const diagnostic = await runExpression(
        "Write-Error 'diagnostic é雪'; exit 7",
        { cwd: process.cwd(), env: process.env },
      );
      expect(diagnostic.exitCode).toBe(7);
      expect(diagnostic.output).toContain("diagnostic é雪");
      expect(diagnostic.output).not.toContain(
        "Preparing modules for first use",
      );
    },
  );

  it("rejects when the shell cannot launch", async () => {
    vi.resetModules();
    vi.doMock("execa", () => ({
      execa: vi.fn().mockRejectedValue(new Error("launch failed")),
    }));
    const { runExpression: runWithLaunchFailure } =
      await import("./batch-execution");

    await expect(
      runWithLaunchFailure("true", { cwd: process.cwd(), env: process.env }),
    ).rejects.toThrow("launch failed");
    vi.doUnmock("execa");
    vi.resetModules();
  });

  it("rejects when output capture fails", async () => {
    vi.resetModules();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const subprocess = Object.assign(
      Promise.resolve({ failed: true, exitCode: 7 }),
      { stdout, stderr },
    );
    vi.doMock("execa", () => ({
      execa: vi.fn(() => {
        queueMicrotask(() => stdout.emit("error", new Error("capture failed")));
        return subprocess;
      }),
    }));
    const { runExpression: runWithCaptureFailure } =
      await import("./batch-execution");

    await expect(
      runWithCaptureFailure("true", { cwd: process.cwd(), env: process.env }),
    ).rejects.toThrow("capture failed");
    vi.doUnmock("execa");
    vi.resetModules();
  });
});

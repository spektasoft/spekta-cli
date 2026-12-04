import { execa } from "execa";
import { StringDecoder } from "node:string_decoder";
import { terminateWindowsProcessTree } from "../utils/terminate-process-tree";

export interface ExpressionResult {
  output: string;
  exitCode: number;
}

export async function runExpression(
  expression: string,
  options: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<ExpressionResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  const windows = process.platform === "win32";
  // Encoding preserves the script through Windows command-line parsing.
  const args = windows
    ? [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(
          "$ProgressPreference = 'SilentlyContinue'\n" +
            "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n" +
            expression,
          "utf16le",
        ).toString("base64"),
      ]
    : ["-c", "--", expression];
  const subprocess = execa(windows ? "powershell.exe" : "bash", args, {
    detached: !windows,
    cwd: options.cwd,
    env: options.env,
    extendEnv: false,
    stdin: "ignore",
    buffer: false,
    encoding: "buffer",
    reject: false,
  });
  let termination: Promise<void> | undefined;
  const abort = () => {
    termination = windows
      ? terminateWindowsProcessTree(subprocess)
      : Promise.resolve().then(() => {
          if (subprocess.pid === undefined) return;
          try {
            process.kill(-subprocess.pid, "SIGKILL");
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
          }
        });
    void termination.catch(() => undefined);
  };
  signal?.addEventListener("abort", abort, { once: true });

  let output = "";
  let captureError: Error | undefined;

  for (const stream of [subprocess.stdout, subprocess.stderr]) {
    if (!stream) {
      captureError ??= new Error("Failed to capture expression output");
      continue;
    }

    const decoder = new StringDecoder("utf8");
    stream.on("data", (chunk: Buffer) => {
      output += decoder.write(chunk);
    });
    stream.once("end", () => {
      output += decoder.end();
    });
    stream.once("error", (error: Error) => {
      captureError ??= error;
    });
  }

  try {
    const result = await subprocess;
    signal?.throwIfAborted();
    if (captureError) throw captureError;

    if (result.failed && result.exitCode === undefined) {
      throw result instanceof Error
        ? result
        : Object.assign(
            new Error(result.shortMessage ?? "Failed to execute expression"),
            result,
          );
    }

    return {
      output,
      exitCode: result.exitCode ?? 0,
    };
  } finally {
    signal?.removeEventListener("abort", abort);
    await termination;
  }
}

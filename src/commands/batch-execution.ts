import { execa } from "execa";
import { StringDecoder } from "node:string_decoder";

export interface ExpressionResult {
  output: string;
  exitCode: number;
}

export async function runExpression(
  expression: string,
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<ExpressionResult> {
  const subprocess = execa("bash", ["-c", "--", expression], {
    cwd: options.cwd,
    env: options.env,
    extendEnv: false,
    stdin: "ignore",
    buffer: false,
    encoding: "buffer",
    reject: false,
  });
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

  const result = await subprocess;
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
}

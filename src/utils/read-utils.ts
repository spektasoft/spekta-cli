import { createReadStream } from "fs";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { encode } from "gpt-tokenizer";
import readline from "readline";

export interface LineRange {
  start: number;
  end: number | "$";
}

export interface FileRequest {
  path: string;
  range?: LineRange;
}

export const parseRange = (rangeStr: string | undefined): LineRange => {
  if (!rangeStr || rangeStr === "1,$") return { start: 1, end: "$" };
  const match = rangeStr.match(/^(\d+),(\d+|\$)$/);
  if (!match)
    throw new Error(
      "Invalid range format. Use 'start,end' (e.g., 10,20 or 50,$).",
    );

  const start = parseInt(match[1], 10);
  const end = match[2] === "$" ? "$" : parseInt(match[2], 10);

  return { start, end };
};

/**
 * Parses a path string like "file.ts[10,20]" into path and range.
 */
export const parseFilePathWithRange = (input: string): FileRequest => {
  const match = input.match(/^(.*)\[(\d+|\$)?(?:,(\d+|\$))?\]$/);
  if (!match) {
    return { path: input };
  }

  const filePath = match[1];
  const startRaw = match[2];
  const endRaw = match[3];

  const range: LineRange = {
    start:
      startRaw === undefined || startRaw === "" ? 1 : parseInt(startRaw, 10),
    end:
      endRaw === undefined || endRaw === ""
        ? "$"
        : endRaw === "$"
          ? "$"
          : parseInt(endRaw, 10),
  };

  return { path: filePath, range };
};

export interface VersionedFileLines {
  lines: string[];
  fullLines: string[];
  total: number;
  version: string;
}

export function isReadVersion(value: unknown): value is string {
  return typeof value === "string" && /^v1-[A-Za-z0-9_-]{43}$/.test(value);
}

/** filePath must be the canonical path returned by read access validation. */
export async function getVersionedFileLines(
  filePath: string,
  range: LineRange,
): Promise<VersionedFileLines> {
  const hash = createHash("sha256")
    .update("spekta-read-v1\0")
    .update(filePath)
    .update("\0");
  const chunks: Buffer[] = [];
  const fileStream = createReadStream(filePath);

  try {
    for await (const rawChunk of fileStream) {
      const chunk =
        typeof rawChunk === "string"
          ? Buffer.from(rawChunk)
          : (rawChunk as Buffer);
      hash.update(chunk);
      chunks.push(chunk);
    }
  } finally {
    fileStream.destroy();
  }

  const input = Readable.from([Buffer.concat(chunks)]);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const fullLines: string[] = [];
  try {
    for await (const line of rl) fullLines.push(line);
  } finally {
    rl.close();
    input.destroy();
  }

  const end = range.end === "$" ? fullLines.length : range.end;
  return {
    lines: fullLines.slice(range.start - 1, end),
    fullLines,
    total: fullLines.length,
    version: `v1-${hash.digest("base64url")}`,
  };
}

export const getFileLines = async (
  filePath: string,
  range: LineRange,
): Promise<{ lines: string[]; total: number }> => {
  const fileStream = createReadStream(filePath);
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  const lines: string[] = [];
  let currentLine = 0;
  const startLine = range.start;
  const endLine = range.end === "$" ? Infinity : range.end;

  for await (const line of rl) {
    currentLine++;
    if (currentLine >= startLine && currentLine <= endLine) {
      lines.push(line);
    }
  }

  return { lines, total: currentLine };
};

export const getTokenCount = (
  text: string,
  options?: Parameters<typeof encode>[1],
): number => {
  return encode(text, options).length;
};

/**
 * Validates if a file range request would exceed the token limit.
 * Optimized to handle full file checks by using the same line-streaming logic.
 */
export const validateFileRange = async (
  filePath: string,
  range: LineRange,
  tokenLimit: number,
): Promise<{
  valid: boolean;
  tokens: number;
  message?: string;
  suggestedMaxLines?: number;
}> => {
  const { lines } = await getFileLines(filePath, range);
  const content = lines.join("\n");
  const tokens = getTokenCount(content);

  if (tokens <= tokenLimit) {
    return { valid: true, tokens };
  }

  const requestedLines = lines.length;
  // Prevent division by zero for empty files
  const avgTokensPerLine = requestedLines > 0 ? tokens / requestedLines : 0;
  const suggestedMaxLines =
    avgTokensPerLine > 0 ? Math.floor(tokenLimit / avgTokensPerLine) : 0;

  const type = range.end === "$" && range.start === 1 ? "Full file" : "Range";
  const message = `${type} exceeds token limit (${tokens} > ${tokenLimit}).${
    suggestedMaxLines > 0 ? ` Try reducing to ~${suggestedMaxLines} lines.` : ""
  }`;

  return {
    valid: false,
    tokens,
    message,
    suggestedMaxLines,
  };
};

/**
 * Splits a string into tokens, respecting single and double quotes.
 * Supports escaping quotes with backslashes (though not required for basic use).
 * Example: `a.ts "b file.ts[1,5]" 'c.ts'` → [`a.ts`, `b file.ts[1,5]`, `c.ts`]
 */
export function tokenizeQuotedPaths(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let i = 0;

  while (i < input.length) {
    const char = input[i];
    const nextChar = i + 1 < input.length ? input[i + 1] : "";

    if (
      char === "\\" &&
      (nextChar === "'" || nextChar === '"' || nextChar === "\\")
    ) {
      // Handle escaped quotes or backslashes
      current += nextChar;
      i += 2;
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote && char === " ") {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
      i++;
      continue;
    }

    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      i++;
      continue;
    }

    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      i++;
      continue;
    }

    current += char;
    i++;
  }

  if (current !== "") {
    tokens.push(current);
  }

  // Strip enclosing quotes from each token if present and matched
  return tokens.map((token) => {
    if (
      (token.startsWith("'") && token.endsWith("'")) ||
      (token.startsWith('"') && token.endsWith('"'))
    ) {
      return token.slice(1, -1);
    }
    return token;
  });
}

import { beforeEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({
  stage: 0,
}));

vi.mock("./compactor/parser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./compactor/parser")>();
  return {
    ...actual,
    resolveLanguage: () => {
      if (failure.stage === 0) {
        throw new Error("native language pack load failure");
      }
      return "typescript";
    },
    getOrCreateParser: () => {
      if (failure.stage === 1) {
        throw new Error("native parser acquisition failure");
      }
      return {
        parse: () => {
          if (failure.stage === 2) {
            throw new Error("native parser failure");
          }
          return null;
        },
      };
    },
  };
});

import { getCompactThreshold, getReadTokenLimit } from "../core/config";
import { compactFile } from "./compactor";
import { getFileLines, getTokenCount } from "./read-utils";
import { validatePathAccess } from "./security";
import { analyzeFile } from "./file-analyzer";

vi.mock("../core/config");
vi.mock("./read-utils");
vi.mock("./security");

describe("analyzeFile with the real compaction path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCompactThreshold).mockReturnValue(1);
    vi.mocked(getReadTokenLimit).mockReturnValue(100);
    vi.mocked(getFileLines).mockResolvedValue({
      lines: ["function example() { return 1; }"],
      total: 1,
    });
    vi.mocked(getTokenCount).mockReturnValue(200);
    vi.mocked(validatePathAccess).mockResolvedValue(undefined);
  });

  it.each([
    [0, "language"],
    [1, "parser"],
    [2, "parse"],
    [3, "missing tree"],
  ])("converts %s failures into raw-only analyzer output", async (stage) => {
    failure.stage = stage;
    const result = await analyzeFile("large.ts", undefined, "linux");

    expect(result).toMatchObject({
      content: "function example() { return 1; }",
      rawTokens: 200,
      isCompacted: false,
      compactionWarning:
        "Compaction analysis is unavailable; only raw token counts are reported.",
    });
    expect(result).not.toHaveProperty("finalTokens");
    expect(result).not.toHaveProperty("exceedsLimit");
    expect(result).not.toHaveProperty("excessTokens");
    expect(result.compactionWarning).not.toMatch(/native/);
  });

  it("keeps null-tree fallback for overview compaction and marks diagnostics unavailable", async () => {
    const content = "function example() { return 1; }";
    failure.stage = 3;

    expect(compactFile("large.ts", content)).toEqual({
      content,
      isCompacted: false,
    });

    const result = await analyzeFile("large.ts", undefined, "linux");
    expect(result.content).toBe(content);
    expect(result.rawTokens).toBe(200);
    expect(result.isCompacted).toBe(false);
    expect(result.compactionWarning).toBe(
      "Compaction analysis is unavailable; only raw token counts are reported.",
    );
    expect(result).not.toHaveProperty("finalTokens");
    expect(result).not.toHaveProperty("exceedsLimit");
    expect(result).not.toHaveProperty("excessTokens");
  });
});

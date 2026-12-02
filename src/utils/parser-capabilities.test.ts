import { describe, expect, it } from "vitest";
import {
  isDiagnosticCompactionUnavailable,
  isStructuralOverviewUnavailable,
  WINDOWS_OVERVIEW_UNAVAILABLE,
} from "./parser-capabilities";

describe("Windows parser-backed capabilities", () => {
  it("supports structural overview on Windows x64 only", () => {
    expect(isStructuralOverviewUnavailable("win32", "x64")).toBe(false);
    expect(isStructuralOverviewUnavailable("win32", "arm64")).toBe(true);
    expect(isStructuralOverviewUnavailable("linux", "x64")).toBe(false);
    expect(isStructuralOverviewUnavailable("darwin", "arm64")).toBe(false);
  });

  it("supports diagnostic compaction on Windows x64 only", () => {
    expect(isDiagnosticCompactionUnavailable("win32", "x64")).toBe(false);
    expect(isDiagnosticCompactionUnavailable("win32", "arm64")).toBe(true);
    expect(isDiagnosticCompactionUnavailable("win32", "ia32")).toBe(true);
    expect(isDiagnosticCompactionUnavailable("linux")).toBe(false);
    expect(isDiagnosticCompactionUnavailable("darwin")).toBe(false);
  });

  it("provides an explicit user-facing unsupported result", () => {
    expect(WINDOWS_OVERVIEW_UNAVAILABLE).toContain("unsupported_operation");
    expect(WINDOWS_OVERVIEW_UNAVAILABLE).toContain("requires Windows x64");
  });
});

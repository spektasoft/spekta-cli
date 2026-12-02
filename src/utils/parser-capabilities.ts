export const WINDOWS_OVERVIEW_UNAVAILABLE =
  "unsupported_operation: Structural overview requires Windows x64. Use an ordinary read without --overview on other Windows architectures.";

export function isStructuralOverviewUnavailable(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): boolean {
  return platform === "win32" && arch !== "x64";
}

export function isDiagnosticCompactionUnavailable(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): boolean {
  return platform === "win32" && arch !== "x64";
}

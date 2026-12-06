import { describe, expect, it } from "vitest";
import { renderBatchReport } from "./batch-report";

describe("renderBatchReport", () => {
  it("renders the manifest and ordered result sections exactly", () => {
    expect(
      renderBatchReport([
        { command: "echo first", output: "first output", exitCode: 0 },
        { command: "false", output: "failure details", exitCode: 7 },
      ]),
    ).toBe(
      "## Manifest\n" +
        "- Result 1 (Exit: 0): echo first\n" +
        "- Result 2 (Exit: 7): false\n\n" +
        "## Result 1\n" +
        "Command: echo first\n\n" +
        "    first output\n\n" +
        "Exit: 0\n\n" +
        "## Result 2\n" +
        "Command: false\n\n" +
        "    failure details\n\n" +
        "Exit: 7",
    );
  });

  it("renders an empty manifest when there are no results", () => {
    expect(renderBatchReport([])).toBe("## Manifest");
  });

  it("keeps an empty output result section", () => {
    expect(
      renderBatchReport([{ command: "true", output: "", exitCode: 0 }]),
    ).toBe(
      "## Manifest\n" +
        "- Result 1 (Exit: 0): true\n\n" +
        "## Result 1\n" +
        "Command: true\n\n\n\n" +
        "Exit: 0",
    );
  });

  it("retains output whitespace and indents nested Markdown", () => {
    expect(
      renderBatchReport([
        {
          command: "cat report.md",
          output: "# Heading  \n\n- item\n  - nested\n\nlast\t\n",
          exitCode: 0,
        },
      ]),
    ).toBe(
      "## Manifest\n" +
        "- Result 1 (Exit: 0): cat report.md\n\n" +
        "## Result 1\n" +
        "Command: cat report.md\n\n" +
        "    # Heading  \n" +
        "    \n" +
        "    - item\n" +
        "      - nested\n" +
        "    \n" +
        "    last\t\n" +
        "    \n\n" +
        "Exit: 0",
    );
  });

  it("keeps multiline commands within their manifest and result labels", () => {
    expect(
      renderBatchReport([
        {
          command: "printf first\n```\n&& printf second",
          output: "done",
          exitCode: 0,
        },
        { command: "echo visible", output: "next", exitCode: 0 },
      ]),
    ).toBe(
      "## Manifest\n" +
        "- Result 1 (Exit: 0):\n\n" +
        "      printf first\n" +
        "      ```\n" +
        "      && printf second\n" +
        "- Result 2 (Exit: 0): echo visible\n\n" +
        "## Result 1\n" +
        "Command:\n\n" +
        "````\n" +
        "printf first\n" +
        "```\n" +
        "&& printf second\n" +
        "````\n\n" +
        "    done\n\n" +
        "Exit: 0\n\n" +
        "## Result 2\n" +
        "Command: echo visible\n\n" +
        "    next\n\n" +
        "Exit: 0",
    );
  });

  it("indents output after LF, CRLF, and bare CR without changing separators", () => {
    expect(
      renderBatchReport([
        {
          command: "cat output",
          output: "first\r\n## heading\rbare heading\nlast",
          exitCode: 0,
        },
      ]),
    ).toBe(
      "## Manifest\n" +
        "- Result 1 (Exit: 0): cat output\n\n" +
        "## Result 1\n" +
        "Command: cat output\n\n" +
        "    first\r\n" +
        "    ## heading\r" +
        "    bare heading\n" +
        "    last\n\n" +
        "Exit: 0",
    );
  });
});

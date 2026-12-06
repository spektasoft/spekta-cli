# Spekta CLI

Spekta is a command-line tool for AI-assisted workspace work. It lets you read and search eligible project files, inspect repository history through a restricted Git interface, and run prompt, review, and code-change workflows. Its workspace operations apply ignore and disclosure rules before returning file information.

## Prerequisites and installation

For development, install a current Node.js 24 LTS release and use its bundled npm. Spekta supports Node.js 22 and newer at runtime. Then clone the Spekta source repository and run these commands from the cloned `spekta-cli` directory:

```bash
git clone https://github.com/spektasoft/spekta-cli.git
cd spekta-cli
npm install --package-lock=false
npm run deploy
```

The install command installs dependencies declared by this checkout without creating or updating a package lockfile. The deploy command builds Spekta and globally links both executables: `spekta` and `spekta-codex-hook`. This repository checkout is the supported installation route described here; there is no published-package installation command in this guide.

### Windows NVM relink troubleshooting

On Windows with an NVM-managed Node installation, `npm run deploy` can finish its build and then report `EEXIST` while `npm link` checks an existing `spekta` or `spekta-codex-hook` shim. Do not assume every `EEXIST` is harmless: first verify that the global `node_modules/spekta-cli` link targets this checkout. When that link is verified, the completed build has already updated the linked CLI through the checkout's `dist` directory; `npm run build` can update that output without relinking. This Windows-only build shortcut does not repair or refresh a wrong link; on Unix, use `npm run deploy` so the entrypoint executable permissions are restored. Do not delete existing shims or use `--force` based on `EEXIST` alone.

If PowerShell blocks the `npm.ps1` or `spekta.ps1` launcher, invoke `npm.cmd` or `spekta.cmd` instead; no execution-policy change is needed.

### Windows x64 support status

Native Windows support targets x64 with Node.js 22 or newer and PowerShell 5.1 or CMD. In PowerShell, invoke the Windows shims as `npm.cmd` and `spekta.cmd`; for example, install from this checkout with `npm.cmd install --package-lock=false`, deploy with `npm.cmd run deploy`, then check `spekta.cmd --help`. For Codex hook setup and supported PowerShell rewrite forms, see [Codex setup and compatibility](guides/codex-setup.md). Windows ARM64 is not supported by this release scope and remains unverified.

Native Windows x64 supports ordinary reads, search, explicit structural read overviews, and diagnostic compaction. This was verified on Windows 10 Pro 22H2 x64 with Node.js v24.16.0, `@xberg-io/tree-sitter-language-pack` 1.27.4, and the wrapper-local `ts-pack-core-node.win32-x64-msvc.node` artifact. The runtime requirement is Node.js 22+ and PowerShell 5.1 or CMD. Windows ARM64 is outside supported scope.

On first parser use, Spekta downloads the required grammars into the writable per-user cache at `%LOCALAPPDATA%\tree-sitter-language-pack\v1.27.4\libs`. First use needs network access; cached grammars support later offline parsing. If grammar acquisition or parser analysis is unavailable, diagnostics retain raw token counts and omit compacted token counts.

## First use

Check that the CLI is available without starting a workflow:

```bash
spekta --help
```

Help works without provider credentials and does not initialize personal configuration. Running `spekta` with no arguments opens the interactive menu and may create initial files under `~/.spekta`. For example, read an eligible file directly:

```bash
spekta read README.md
```

Use `spekta --help` for the command list and `spekta <command> --help` or `spekta help <command>` for command details. AI workflows that call a provider need that provider's credentials: OpenRouter configurations without an explicit type use `OPENROUTER_API_KEY`; Gemini configurations use `GEMINI_API_KEY`. Help and workspace inspection do not require those keys.

### Searching workspace roots

`spekta rg` reports one positional outcome per requested root. Unavailable roots are identified by position without disclosing their names, and requested scope remains incomplete even when the eligible roots have no matches. If the response budget is exceeded, Spekta cancels the search and withholds every match. Reduce the requested roots or narrow the search with a pattern, path, or glob; you can also increase `--allowance` within the configured ceiling.

### Run a terminal batch

Use `spekta batch` to run quoted shell expressions sequentially and collect their combined output into one Markdown report. On Linux, each expression runs in a fresh Bash shell; on Windows, it runs in a fresh PowerShell shell. Shell-local changes such as `cd` and variable assignments do not carry into the next expression, while filesystem side effects remain. Commands run with your permissions, so review arbitrary expressions for security and side effects; batch is not a sandbox.

The default report is written to stdout, with progress on stderr. For example, in Bash:

```bash
spekta batch 'git status --short' 'git diff --stat'
```

Add `--temp` to save the report to a unique Markdown file in the OS temporary directory. Stdout then contains only its absolute path; the caller owns cleanup:

```bash
report_notice=$(spekta batch --temp 'git status --short' 'git diff --stat')
report_path=${report_notice#Output: }
cat "$report_path"
rm "$report_path"
rmdir "$(dirname "$report_path")"
```

In PowerShell, quote each expression as a separate argument and use the Windows shim when needed:

```powershell
spekta.cmd batch 'Get-Location' 'git status --short'
$notice = spekta.cmd batch --temp 'Get-Location' 'git status --short'
$reportPath = $notice -replace '^Output: ', ''
Get-Content -Raw $reportPath
Remove-Item $reportPath
Remove-Item (Split-Path $reportPath)
```

The Batch output budget defaults to 5,000 tokens and accepts 1–10,000. It counts captured command text before report formatting, not the complete report or process resource use; large or unending output can consume substantial memory or time. A result that fits exactly is included. An oversized result is withheld in full after its command finishes, marked `Skipped: allowance exceeded`, and stops later execution. If no allowance remains before a command, it is marked `Skipped: not executed`; the report distinguishes whether a skipped command ran. Ctrl+C stops the active command tree, publishes no partial report, and exits 130. See [Agent command and recovery reference](guides/agent-reference.md) and `spekta help batch` for the full contract.

## Set up Codex

Spekta's Codex hook can route supported shell inspection requests through Spekta's workspace policies. Preview the proposed changes first, then apply them if they look right:

```bash
spekta setup --global --codex --dry-run
spekta setup --global --codex --apply
spekta status --global --codex
```

The setup command owns a marked Spekta section in `~/.codex/AGENTS.md` and its hook entry in `~/.codex/hooks.json`. It preserves unrelated instruction text and configuration. Preview prints planned file contents and makes no changes; apply writes them. Setup checks for competing or ambiguous active hooks and refuses when it cannot safely proceed. The hook executable must be on `PATH`. Status reports configured components, but configuration does not prove Codex has trusted or activated the hook. Review and trust the exact hook through Codex's `/hooks` interface, then follow the runtime verification steps reported by status. Project-local hooks also depend on project trust.

MCP registration is optional. It requires a compatible Codex executable on `PATH` (0.160.1 or newer for the verified session-workspace launch contract), as well as the Spekta CLI. To include it, use:

```bash
spekta setup --global --codex --dry-run --mcp
spekta setup --global --codex --apply --mcp
```

MCP registration configures an opt-in stdio server; start a new Codex session to load it. For verified platforms, hook behavior, supported command forms, and remaining limits, see [Codex setup and compatibility](guides/codex-setup.md).

## Remove Codex integration

Preview and apply integration removal before removing the CLI. Uninstall affects Spekta-owned Codex integration files and preserves unrelated Codex content; it does not remove the npm-linked CLI:

```bash
spekta uninstall --global --codex --dry-run
spekta uninstall --global --codex --apply
```

## Remove the CLI

The deployment script links this checkout under the package name `spekta-cli`. From any directory, remove that global link with npm:

```bash
npm unlink --global spekta-cli
```

This removes the CLI executables but keeps the source checkout and your personal `~/.spekta` settings. Spekta never deletes personal configuration automatically. If you also choose to delete it, inspect `~/.spekta` first: it may contain provider configuration and secrets, global ignore rules, personal prompts, and generated output. Then remove the directory explicitly:

```bash
rm -ri ~/.spekta
```

The interactive removal asks before deleting its contents. Skip this step to keep your personal settings.

## Testing

See the [manual readiness check before push or merge](guides/manual-readiness.md) for the native-Windows procedure, changed-file test selection, smoke commands and prerequisites, result rules, and full-suite/platform coverage.

## Command reference

Run `spekta --help` for every built-in command and supported proxy family, including commands not shown in the interactive menu. Use `spekta <command> --help` or `spekta help <command>` for accepted syntax and examples. For example:

```bash
spekta --help
spekta read --help
spekta git diff --help
```

The detailed references explain the limits and configuration behind common workflows:

- [Agent command and recovery reference](guides/agent-reference.md): retrieval commands, bounded recovery, routing, status interpretation, and handoffs.
- [Workspace inspection](guides/inspection.md): discovery, Git inspection, policy, and response limits.
- [Prompts and workflows](guides/workflows.md): prompt templates, generated output, and commit workflows.
- [Runtime and configuration](guides/configuration.md): assets, providers, environment variables, and ignore rules.
- [Codex setup and compatibility](guides/codex-setup.md): hook setup, trust, supported requests, and removal.

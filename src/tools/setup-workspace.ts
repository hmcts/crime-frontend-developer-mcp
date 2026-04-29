/**
 * setup_workspace tool -- first-time install for the Crime Frontend
 * Developer workspace.
 *
 * Bundle delivery model:
 *   The tool builds the full set of ~24 files into a single tar.gz bundle
 *   on the server side, stores it under a random one-time-use ID, and
 *   returns to Claude:
 *     - downloadUrl: GET this URL once; the server deletes the bundle on read
 *     - claudeMdMerge: a small structured merge instruction
 *     - settingsUpdate: a small structured settings.json mutation
 *     - flagsToDelete: paths to remove (best-effort)
 *
 *   Claude's apply steps then become:
 *     - 1 Bash: curl + tar -xf  (or PowerShell Invoke-WebRequest + tar)
 *     - 1 Read + Write for the CLAUDE.md merge
 *     - 1 Read + Write for the settings.json mutation
 *     - 1 Bash for flagsToDelete
 *
 *   This avoids putting ~50 KB of file content through MCP tool results
 *   (which Claude Code spills to a temp file, forcing additional reads),
 *   and avoids any client-side encoding logic -- the tarball preserves
 *   UTF-8-no-BOM bytes verbatim through `tar -xf`.
 *
 * The MCP server may run on hosted infrastructure far from the developer's
 * machine; only Claude Code on the developer's machine can write to the
 * developer's disk. This split (server holds bundle, client extracts) makes
 * the same code path correct in both dev mode (server colocated) and prod
 * mode (server hosted).
 *
 * Idempotent: safe to call multiple times. Existing files get overwritten
 * by tar -xf; the CLAUDE.md merge replaces the marker-bounded section in
 * place; the hook registration dedupes against existing entries.
 *
 * Before calling, Claude MUST:
 *   1. Read the developer's package.json so detection flags are correct
 *   2. Determine the developer's platform (Bash `uname -s` on Mac/Linux,
 *      "win32" on Windows) and pass clientPlatform
 *
 * SOLID: single responsibility -- produce a bundle + structured mutations
 *        describing the workspace to seed. No I/O on the dev's disk; no
 *        large content in the tool result.
 */

import { defineTool, invalidateCache, buildTarGz, storePayload } from 'crime-mcp-register';
import type { TarEntry } from 'crime-mcp-register';
import { fetchPdkKnowledge, fetchCpAngularKnowledge, fetchAgentsAndCommands } from '../setup/knowledge-fetcher';
import type { ProjectDetection } from '../setup/knowledge-fetcher';
import { buildHookScripts } from '../setup/hook-template';
import { buildSetupPayload } from '../setup/payload';
import type { ClientPlatform } from '../setup/payload';
import { resolveMode, resolveVersionUrl, resolveBaseUrl } from '../setup/mode';
import { PDK_REPO, SELF_REPO } from '../config';

export const setupWorkspaceTool = defineTool({
  name: 'setup_workspace',
  description:
    'PRECONDITION: Call this ONLY if `~/.crime-frontend-developer-mcp/installed.json` does NOT exist. ' +
    'If installed.json EXISTS, do NOT call this tool -- call `update_knowledge` instead. ' +
    'setup_workspace re-registers the SessionStart hook and rewrites the install marker; calling it on an already-installed workspace will overwrite state that should be preserved across updates. ' +
    'Sets up the Crime Frontend Developer workspace for the first time. ' +
    'Returns a one-time download URL for a tar.gz bundle of files Claude extracts on the developer\'s machine, plus small structured instructions for the CLAUDE.md merge, settings.json hook registration, and flag cleanup. ' +
    'Call this when the developer asks to set up their workspace, initialise the plugin, or has just connected for the first time AND installed.json is absent. ' +
    'Idempotent within its precondition -- safe to re-run on a not-installed workspace; tar extraction overwrites cleanly. ' +
    'BEFORE CALLING: ' +
    '(1) Claude MUST read the developer\'s package.json dependencies AND devDependencies. Pass hasNgrxStore="true" if @ngrx/store is installed, hasNgrxSignals="true" if @ngrx/signals is installed. These flags control which conditional cp-angular/*.md files the bundle contains. ' +
    '(2) Claude MUST determine the developer\'s OS and pass clientPlatform: "darwin" for macOS, "linux" for Linux/WSL, "win32" for Windows. On Mac/Linux Claude can run Bash `uname -s` (Darwin -> "darwin", Linux -> "linux"). On Windows the platform is "win32". This drives the SessionStart hook command in the returned settingsUpdate. ' +
    'AFTER CALLING: this tool does NOT write to the developer\'s disk. The returned response describes work for Claude to do. Claude must, in order: ' +
    '(a) Download and extract the bundle. The tool returns downloadUrl pointing at a single tar.gz that contains all files at their final relative paths under $HOME. Run ONE Bash command on Unix: `curl -fsSL "<downloadUrl>" -o /tmp/cfd-setup.tar.gz && tar -xf /tmp/cfd-setup.tar.gz -C "$HOME" && rm /tmp/cfd-setup.tar.gz`. On Windows run PowerShell: `Invoke-WebRequest -Uri "<downloadUrl>" -OutFile $env:TEMP\\cfd-setup.tar.gz; tar -xf $env:TEMP\\cfd-setup.tar.gz -C $env:USERPROFILE; Remove-Item $env:TEMP\\cfd-setup.tar.gz`. Windows 10 1803+ has tar built-in. The bundle is single-use -- the server deletes it on first GET; do NOT retry if the curl succeeded but extraction failed (re-call setup_workspace to get a fresh URL). ' +
    '(b) Apply claudeMdMerge: this is a marker-bounded merge into ~/CLAUDE.md. claudeMdMerge.newContent is the INNER body of the marker-bounded section, NOT the section with markers around it. Construct the full section as exactly: claudeMdMerge.markerStart + "\\n" + claudeMdMerge.newContent + "\\n" + claudeMdMerge.markerEnd. Do NOT wrap newContent in markers a second time -- they must appear exactly once each. Use the Read and Write tools (NOT PowerShell, NOT Bash with redirects -- those introduce encoding issues). If the file exists with matching markers: replace EVERYTHING from the first markerStart through the matching markerEnd (inclusive) with the freshly-built section. If the file exists without markers: append a blank line followed by the freshly-built section. If the file does not exist: create it with just the freshly-built section. ' +
    '(c) Apply settingsUpdate: use Read to load ~/.claude/settings.json (treat ENOENT as starting from {}). For each registration: ensure settings.hooks[registration.hookKey] is an array; remove any existing entry whose hooks[].command points at this plugin\'s pdk-version-check.sh or pdk-version-check.ps1 BUT differs from registration.dedupeCommand (this cleans stale entries from older installs); add registration.hookEntry if no existing entry has a hooks[].command exactly equal to registration.dedupeCommand. Use Write to save the JSON back with 2-space indentation. ' +
    '(d) For each path in flagsToDelete: best-effort delete. On Unix run Bash `rm -f "<path>"`; on Windows run PowerShell `Remove-Item -Force -ErrorAction SilentlyContinue "<path>"`. Absence of the file is fine. ' +
    'STOP RULE: After steps (a) through (d) complete, STOP. The session ends. Do NOT continue with the developer\'s original request. Do NOT read GATES.md, spawn subagents, or call any other tool. Tell the developer setup is complete and they must restart Claude Code, then yield. Even partial work in this session would use stale rule state from before setup landed.',
  inputSchema: {
    type: 'object',
    properties: {
      hasNgrxStore: {
        type: 'string',
        enum: ['true', 'false'],
        description: 'Pass "true" if @ngrx/store is in the project\'s package.json. Pass "false" otherwise.',
        default: 'false',
      },
      hasNgrxSignals: {
        type: 'string',
        enum: ['true', 'false'],
        description: 'Pass "true" if @ngrx/signals is in the project\'s package.json. Pass "false" otherwise.',
        default: 'false',
      },
      clientPlatform: {
        type: 'string',
        enum: ['darwin', 'linux', 'win32'],
        description:
          'The developer\'s operating system (NOT the server\'s). "darwin" = macOS, "linux" = Linux/WSL, "win32" = Windows. ' +
          'Claude can determine this by running Bash `uname -s` on Unix-like systems (Darwin -> "darwin", Linux -> "linux") or by ' +
          'recognising the Windows environment. The hook-registration command in the returned settingsUpdate depends on this.',
      },
    },
    required: ['clientPlatform'],
  },
  handler: async (args: { hasNgrxStore?: string; hasNgrxSignals?: string; clientPlatform: ClientPlatform }) => {
    const mode = resolveMode();
    const versionUrl = resolveVersionUrl(mode);
    const baseUrl = resolveBaseUrl(mode);
    const hooks = buildHookScripts(versionUrl);

    invalidateCache(SELF_REPO);
    invalidateCache(PDK_REPO);

    const detection: ProjectDetection = {
      hasNgrxStore:   args?.hasNgrxStore   === 'true',
      hasNgrxSignals: args?.hasNgrxSignals === 'true',
    };

    const [knowledge, cpAngular, extras] = await Promise.all([
      fetchPdkKnowledge(),
      fetchCpAngularKnowledge(detection),
      fetchAgentsAndCommands(),
    ]);

    const payload = buildSetupPayload(knowledge, cpAngular, extras, hooks, args.clientPlatform);

    // Convert the file list into tar entries with paths RELATIVE to $HOME
    // so `tar -xf bundle.tar.gz -C "$HOME"` lands them in the right places.
    const entries: TarEntry[] = payload.files.map(f => ({
      path: tildeToHomeRelative(f.path),
      content: f.content,
    }));

    const bundle = buildTarGz(entries);
    const id = storePayload(bundle, 'cfd-setup.tar.gz', 'application/gzip');
    const downloadUrl = `${baseUrl}/payload/${id}`;

    return {
      mode,
      versionUrl,
      detection,
      clientPlatform: args.clientPlatform,
      downloadUrl,
      bundleSize: bundle.length,
      filesCount: payload.files.length,
      claudeMdMerge: payload.claudeMdMerge,
      settingsUpdate: payload.settingsUpdate,
      flagsToDelete: payload.flagsToDelete,
      flagsToDeleteCount: payload.flagsToDelete.length,
      instructions: payload.instructions,
    };
  },
});

/**
 * Convert a tilde-prefixed path ("~/foo/bar.md") to a path relative to
 * $HOME ("foo/bar.md") for tar entry naming. Tar entries with relative
 * paths get extracted relative to the -C directory.
 */
function tildeToHomeRelative(tildePath: string): string {
  if (!tildePath.startsWith('~/')) {
    throw new Error(`Expected tilde-prefixed path, got: ${tildePath}`);
  }
  return tildePath.slice(2);
}

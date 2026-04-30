/**
 * update_knowledge tool -- knowledge-only refresh, same delivery model as
 * setup_workspace.
 *
 * Returns a one-time download URL for a tar.gz bundle of the refreshed
 * knowledge files (cp-angular rules, agents, commands, version state),
 * plus a CLAUDE.md merge instruction and a flagsToDelete entry that
 * clears ~/.claude/pdk-update-available.
 *
 * Does NOT touch the install marker, settings.json, or hook scripts --
 * those are written once at first setup and preserved across all updates.
 */

import { defineTool, invalidateCache, buildTarGz, storePayload } from 'crime-mcp-register';
import type { TarEntry } from 'crime-mcp-register';
import { fetchPdkKnowledge, fetchCpAngularKnowledge, fetchAgentsAndCommands } from '../setup/knowledge-fetcher';
import type { ProjectDetection } from '../setup/knowledge-fetcher';
import { buildUpdatePayload } from '../setup/payload';
import { buildHookScripts } from '../setup/hook-template';
import { resolveMode, resolveBaseUrl } from '../setup/mode';
import { PDK_REPO, SELF_REPO } from '../config';

export const updateKnowledgeTool = defineTool({
  name: 'update_knowledge',
  description:
    'PRECONDITION: Call this ONLY if `~/.crime-frontend-developer-mcp/installed.json` EXISTS AND the developer has explicitly confirmed they want to apply a pending update. ' +
    'If installed.json does NOT exist, do NOT call this tool -- call `setup_workspace` instead. ' +
    'update_knowledge does not register the SessionStart hook or write the install marker; calling it on a workspace that has not yet been set up would leave the workspace half-installed. ' +
    'Refreshes PDK knowledge files, cp-angular rule files, agents, commands and the CLAUDE.md section. ' +
    'Returns a one-time download URL for a tar.gz bundle Claude extracts on the developer\'s machine, plus a CLAUDE.md merge instruction and a flagsToDelete entry. ' +
    'Do NOT call this just because ~/.claude/pdk-update-available exists -- the flag means an update is available, not that it should be applied without asking. The instructions field flow surfaces an available update and asks the developer first; this tool gets called on the "apply now" branch. ' +
    'BEFORE CALLING: Claude MUST read the developer\'s package.json dependencies AND devDependencies. Pass hasNgrxStore="true" if @ngrx/store is installed, hasNgrxSignals="true" if @ngrx/signals is installed. ' +
    'AFTER CALLING: this tool does NOT write to the developer\'s disk. Claude must, in order: ' +
    '(a) Download and extract the bundle. The tool returns downloadUrl pointing at a single tar.gz containing all refreshed files at their final relative paths under $HOME. Run ONE Bash command on Unix: `curl -fsSL "<downloadUrl>" -o /tmp/cfd-update.tar.gz && tar -xf /tmp/cfd-update.tar.gz -C "$HOME" && rm /tmp/cfd-update.tar.gz`. On Windows run PowerShell: `Invoke-WebRequest -Uri "<downloadUrl>" -OutFile $env:TEMP\\cfd-update.tar.gz; tar -xf $env:TEMP\\cfd-update.tar.gz -C $env:USERPROFILE; Remove-Item $env:TEMP\\cfd-update.tar.gz`. The bundle is single-use -- do NOT retry; re-call update_knowledge to get a fresh URL if extraction fails. ' +
    '(b) Apply claudeMdMerge: marker-bounded merge into ~/CLAUDE.md. claudeMdMerge.newContent is the INNER body. Construct the full section as exactly: claudeMdMerge.markerStart + "\\n" + claudeMdMerge.newContent + "\\n" + claudeMdMerge.markerEnd. Do NOT wrap newContent in markers a second time. Use the Read and Write tools (NOT PowerShell or Bash redirects -- those introduce encoding issues). If the file exists with matching markers: replace from the first markerStart through the matching markerEnd (inclusive) with the freshly-built section. If no markers: append a blank line then the section. If the file is missing: create it with the section. ' +
    '(c) For each path in flagsToDelete: best-effort delete. On Unix run Bash `rm -f "<path>"`; on Windows run PowerShell `Remove-Item -Force -ErrorAction SilentlyContinue "<path>"`. The pdk-update-available flag in particular MUST be deleted so the next session does not re-trigger the update prompt. ' +
    'STOP RULE: After steps (a) through (c) complete, STOP. The session ends. Do NOT continue with the developer\'s original request. Do NOT spawn subagents or call any other tool. Tell the developer the refresh is complete and they must restart Claude Code, then yield. ' +
    'This tool does NOT touch the install marker at ~/.crime-frontend-developer-mcp/installed.json -- preserved across updates. It also does NOT touch settings.json -- the SessionStart hook registration is preserved.',
  inputSchema: {
    type: 'object',
    properties: {
      force: {
        type: 'string',
        enum: ['true', 'false'],
        description: 'Re-seed even if local hash matches remote. Defaults to false.',
        default: 'false',
      },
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
    },
  },
  handler: async (args: { force?: string; hasNgrxStore?: string; hasNgrxSignals?: string }) => {
    const mode = resolveMode();
    const baseUrl = resolveBaseUrl(mode);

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

    // Re-build the hook scripts each time so any fix to the hook template
    // propagates via update_knowledge as well as setup_workspace. The settings.json
    // entry that points at these scripts is set once at first install and untouched
    // here -- only the script files themselves are updated.
    const hooks = buildHookScripts(`${baseUrl}/version`);

    const payload = buildUpdatePayload(knowledge, cpAngular, extras, hooks);

    const entries: TarEntry[] = payload.files.map(f => ({
      path: tildeToHomeRelative(f.path),
      content: f.content,
    }));

    const bundle = buildTarGz(entries);
    const id = storePayload(bundle, 'cfd-update.tar.gz', 'application/gzip');
    const downloadUrl = `${baseUrl}/payload/${id}`;

    return {
      detection,
      downloadUrl,
      bundleSize: bundle.length,
      filesCount: payload.files.length,
      claudeMdMerge: payload.claudeMdMerge,
      flagsToDelete: payload.flagsToDelete,
      flagsToDeleteCount: payload.flagsToDelete.length,
      instructions: payload.instructions,
    };
  },
});

function tildeToHomeRelative(tildePath: string): string {
  if (!tildePath.startsWith('~/')) {
    throw new Error(`Expected tilde-prefixed path, got: ${tildePath}`);
  }
  return tildePath.slice(2);
}
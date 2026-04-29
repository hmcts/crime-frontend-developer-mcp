/**
 * Direct-to-disk application of setup/update payloads.
 *
 * STATUS: NOT used by setup_workspace or update_knowledge anymore. The tools
 * return the payload to Claude, which writes the files locally on the
 * developer's machine. This is the only correct architecture when the MCP
 * server is hosted away from the developer's machine -- the server cannot
 * write to the developer's disk.
 *
 * The functions in this module are KEPT for two purposes:
 *   1. Standalone integration testing -- can drive a payload through to
 *      disk in dev mode without going through Claude
 *   2. Reference for the application logic Claude follows (the JSON-merge
 *      and stale-cleanup code below documents the same operations Claude
 *      is instructed to perform via the tool descriptions)
 *
 * History: an earlier iteration had the tool handlers call applySetupPayload
 * directly. That worked in dev mode where the server runs on the developer's
 * machine but would not work in a hosted production deployment, where the
 * server's home directory is not the developer's home directory. The
 * tool-returns-payload model fixes this -- same code path for dev and prod.
 *
 * SOLID:
 *   - Single responsibility: payload -> disk (when called).
 *   - Pure side-effect functions: no fetching, no payload construction.
 *   - Idempotent: re-running the same payload produces the same result.
 *   - Atomic-ish: per-step error reporting, but no partial-rollback (a write
 *     failure mid-stream leaves earlier writes in place).
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import type {
  FileWrite, MarkerMergeInstruction, SettingsMutation, SetupPayload,
} from './payload';
import { MARKER_START, MARKER_END } from './payload';

export interface ApplyResult {
  success: boolean;
  filesWritten: string[];
  claudeMdMerged: boolean;
  hookRegistered?: boolean;
  flagDeleted?: boolean;
  errors: string[];
}

/**
 * Resolve a tilde-prefixed path to an absolute path on the current OS.
 *
 * Examples:
 *   '~/crime-frontend-claude/cp-angular/PDK.md'        -> 'C:\\Users\\efear\\crime-frontend-claude\\PDK.md' (Windows)
 *                                  '/Users/efear/crime-frontend-claude/cp-angular/PDK.md'      (macOS)
 *                                  '/home/efear/crime-frontend-claude/cp-angular/PDK.md'       (Linux)
 *   '~/.claude/settings.json'    -> '<home>/.claude/settings.json'
 */
function resolvePath(tildePath: string): string {
  if (!tildePath.startsWith('~/')) {
    throw new Error(`Expected tilde-prefixed path, got: ${tildePath}`);
  }
  return path.join(os.homedir(), tildePath.slice(2));
}

/**
 * Write a single file, ensuring its parent directory exists.
 * UTF-8 without BOM (Node.js default for fs.writeFile with a string argument).
 */
async function writeOneFile(file: FileWrite): Promise<void> {
  const fullPath = resolvePath(file.path);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, file.content, { encoding: 'utf-8' });
}

/**
 * Apply a marker-bounded merge to ~/CLAUDE.md.
 *
 * Behaviour:
 *   - File doesn't exist           -> create with just the marker block
 *   - File exists, both markers    -> replace content between them
 *   - File exists, neither marker  -> append marker block, preserve existing
 *   - File exists, only one marker -> throw (corrupt state)
 *   - File exists, markers swapped -> throw (corrupt state)
 */
async function applyClaudeMdMerge(merge: MarkerMergeInstruction): Promise<void> {
  const fullPath = resolvePath(merge.path);
  const block = `${MARKER_START}\n${stripExistingMarkers(merge.newContent)}\n${MARKER_END}\n`;

  let existing: string;
  try {
    existing = await fs.readFile(fullPath, 'utf-8');
  } catch (err: unknown) {
    if ((err as { code?: string }).code === 'ENOENT') {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, block, { encoding: 'utf-8' });
      return;
    }
    throw err;
  }

  const startIdx = existing.indexOf(MARKER_START);
  const endIdx   = existing.indexOf(MARKER_END);

  if (startIdx === -1 && endIdx === -1) {
    const separator = existing.endsWith('\n') ? '\n' : '\n\n';
    await fs.writeFile(fullPath, existing + separator + block, { encoding: 'utf-8' });
    return;
  }

  if (startIdx === -1 || endIdx === -1) {
    throw new Error(
      `~/CLAUDE.md has only one of the two markers -- corrupt state. Manual repair required before update can apply.`,
    );
  }
  if (endIdx < startIdx) {
    throw new Error(
      `~/CLAUDE.md markers are in wrong order (END before START) -- corrupt state.`,
    );
  }

  const before = existing.slice(0, startIdx);
  const after  = existing.slice(endIdx + MARKER_END.length);
  // Re-insert WITHOUT a trailing newline because `block` already has one and
  // we don't want to double up against `after`.
  const replaced = `${before}${block.trimEnd()}${after.startsWith('\n') ? '' : '\n'}${after}`;
  await fs.writeFile(fullPath, replaced, { encoding: 'utf-8' });
}

/**
 * Some payload builders pre-wrap newContent with the markers themselves
 * (legacy: when Claude was applying the merge it needed the markers visible
 * inside `newContent`). When we apply directly, we wrap them ourselves around
 * the raw content -- strip any pre-existing wrap to avoid duplication.
 */
function stripExistingMarkers(content: string): string {
  let s = content;
  if (s.startsWith(MARKER_START)) {
    s = s.slice(MARKER_START.length).replace(/^\n/, '');
  }
  if (s.endsWith(MARKER_END)) {
    s = s.slice(0, -MARKER_END.length).replace(/\n$/, '');
  }
  return s.trim();
}

/**
 * Idempotent registration of one or more hooks in ~/.claude/settings.json.
 *
 * For each registration, merges the hook entry under `hooks.<hookKey>`,
 * deduping by `dedupeCommand`. Idempotent -- the only registration today is
 * SessionStart, but the function is generic so additional hook keys could be
 * added later if Claude Code's hook surface evolves.
 *
 * Never destroys other hook entries the user has registered. Returns true if
 * any registration was newly added; false if all were already present.
 */
async function applySettingsMutation(mut: SettingsMutation): Promise<boolean> {
  const fullPath = resolvePath(mut.path);
  let settings: any = {};

  try {
    const raw = await fs.readFile(fullPath, 'utf-8');
    settings = JSON.parse(raw);
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code !== 'ENOENT') {
      throw new Error(
        `~/.claude/settings.json is not valid JSON. Manual repair required: ${(err as Error).message}`,
      );
    }
    // ENOENT: continue with empty {}
  }

  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error(`~/.claude/settings.json must be a JSON object, found ${typeof settings}`);
  }
  if (!settings.hooks || typeof settings.hooks !== 'object') {
    settings.hooks = {};
  }

  // --- Stale hook cleanup ----------------------------------------------------
  // Earlier iterations of this plugin registered the hook with a mode-suffix
  // argument (e.g. `... pdk-version-check.sh session-start`), and additionally
  // registered a PreToolUse hook with `... pdk-version-check.sh pre-tool`.
  // The current setup uses a single SessionStart-only registration with no
  // mode argument. Both old shapes need cleanup so a re-run of setup_workspace
  // doesn't leave duplicate or orphaned hook entries on existing dev machines.
  //
  // We strip any hook ENTRY (under any hookKey) whose command points at this
  // plugin's hook script BUT differs from the new dedupeCommand we are about
  // to register. Hook entries that match the new dedupeCommand exactly are
  // left alone -- the registration loop below will treat them as already-present
  // and not re-add them. Unrelated hooks (other plugins, user-added) stay.
  let staleRemoved = false;
  const newDedupeCommands = new Set(mut.registrations.map(r => r.dedupeCommand));
  for (const hookKey of Object.keys(settings.hooks)) {
    if (!Array.isArray(settings.hooks[hookKey])) continue;
    const before = settings.hooks[hookKey].length;
    settings.hooks[hookKey] = settings.hooks[hookKey].filter((group: any) => {
      if (!Array.isArray(group?.hooks)) return true;
      // Drop the group if any of its commands point at our script AND the
      // command is not the canonical new dedupe command we plan to keep.
      const isStaleOurs = group.hooks.some((h: any) => {
        const cmd = typeof h?.command === 'string' ? h.command : '';
        const ourScript = cmd.includes('pdk-version-check.ps1') || cmd.includes('pdk-version-check.sh');
        return ourScript && !newDedupeCommands.has(cmd);
      });
      return !isStaleOurs;
    });
    if (settings.hooks[hookKey].length === 0) {
      delete settings.hooks[hookKey];
    } else if (settings.hooks[hookKey].length !== before) {
      staleRemoved = true;
    }
    if (settings.hooks[hookKey] === undefined && before > 0) {
      staleRemoved = true;
    }
  }

  let anyAdded = false;

  for (const reg of mut.registrations) {
    if (!Array.isArray(settings.hooks[reg.hookKey])) {
      settings.hooks[reg.hookKey] = [];
    }
    const list: any[] = settings.hooks[reg.hookKey];

    const alreadyRegistered = list.some(group =>
      Array.isArray(group?.hooks) &&
      group.hooks.some((h: any) => h?.command === reg.dedupeCommand),
    );
    if (alreadyRegistered) continue;

    list.push(reg.hookEntry);
    anyAdded = true;
  }

  if (anyAdded || staleRemoved) {
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, JSON.stringify(settings, null, 2) + '\n', { encoding: 'utf-8' });
  }
  return anyAdded || staleRemoved;
}

/**
 * Best-effort delete of the ~/.claude/pdk-update-available flag file.
 * Only relevant in the update_knowledge flow. Missing file is not an error.
 */
async function deleteUpdateFlag(): Promise<boolean> {
  const flag = path.join(os.homedir(), '.claude', 'pdk-update-available');
  try {
    await fs.unlink(flag);
    return true;
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Best-effort delete of the ~/.claude/.cfm-last-check throttle marker. This
 * was used by the old PreToolUse hook to throttle remote version checks.
 * PreToolUse has been removed entirely; the marker is leftover state with no
 * consumer. Cleared on every setup_workspace run so existing installs from the
 * old version come into line. Missing file is not an error.
 */
async function deleteThrottleMarker(): Promise<boolean> {
  const marker = path.join(os.homedir(), '.claude', '.cfm-last-check');
  try {
    await fs.unlink(marker);
    return true;
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT') return false;
    throw err;
  }
}

// --- Public API --------------------------------------------------------------

/**
 * Apply a full setup payload: write files, merge CLAUDE.md, register hook.
 * Used by setup_workspace.
 */
export async function applySetupPayload(payload: SetupPayload): Promise<ApplyResult> {
  const written: string[] = [];
  const errors: string[] = [];
  let merged = false;
  let registered: boolean | undefined;

  for (const file of payload.files) {
    try {
      await writeOneFile(file);
      written.push(file.path);
    } catch (err) {
      errors.push(`Write ${file.path}: ${(err as Error).message}`);
    }
  }

  try {
    await applyClaudeMdMerge(payload.claudeMdMerge);
    merged = true;
  } catch (err) {
    errors.push(`CLAUDE.md merge: ${(err as Error).message}`);
  }

  try {
    registered = await applySettingsMutation(payload.settingsUpdate);
  } catch (err) {
    errors.push(`Hook registration: ${(err as Error).message}`);
  }

  // Clear leftover throttle marker from any previous PreToolUse install.
  // Best-effort; ignored if the file doesn't exist.
  try {
    await deleteThrottleMarker();
  } catch (err) {
    errors.push(`Throttle marker cleanup: ${(err as Error).message}`);
  }

  return {
    success: errors.length === 0,
    filesWritten: written,
    claudeMdMerged: merged,
    hookRegistered: registered,
    errors,
  };
}

/**
 * Apply a knowledge-only refresh payload: write files, merge CLAUDE.md,
 * delete the update-available flag. Does NOT touch settings.json.
 * Used by update_knowledge.
 */
export async function applyUpdatePayload(
  payload: Omit<SetupPayload, 'settingsUpdate'>,
): Promise<ApplyResult> {
  const written: string[] = [];
  const errors: string[] = [];
  let merged = false;
  let flagDeleted: boolean | undefined;

  for (const file of payload.files) {
    try {
      await writeOneFile(file);
      written.push(file.path);
    } catch (err) {
      errors.push(`Write ${file.path}: ${(err as Error).message}`);
    }
  }

  try {
    await applyClaudeMdMerge(payload.claudeMdMerge);
    merged = true;
  } catch (err) {
    errors.push(`CLAUDE.md merge: ${(err as Error).message}`);
  }

  try {
    flagDeleted = await deleteUpdateFlag();
  } catch (err) {
    errors.push(`Update-flag delete: ${(err as Error).message}`);
  }

  return {
    success: errors.length === 0,
    filesWritten: written,
    claudeMdMerged: merged,
    flagDeleted,
    errors,
  };
}

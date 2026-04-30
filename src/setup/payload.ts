/**
 * Payload builders -- turn fetched knowledge + hook scripts into
 * a structured list of file-write instructions for Claude.
 *
 * Claude does not receive absolute paths -- it receives tilde-prefixed paths
 * that it expands against the dev's $HOME using its Write tool.
 *
 * SOLID:
 *   - Pure functions. No I/O. No side effects.
 *   - One builder per intent (full setup vs knowledge-only refresh).
 */

import type {
  PdkKnowledge, CpAngularKnowledge, AgentsAndCommands,
} from './knowledge-fetcher';
import type { HookScripts } from './hook-template';

export interface FileWrite {
  path: string;             // tilde-prefixed, forward-slash for cross-platform
  content: string;
  description: string;      // human-readable, for Claude's narration
}

export interface SetupPayload {
  encoding: EncodingRequirement;
  files: FileWrite[];
  settingsUpdate: SettingsMutation;
  claudeMdMerge: MarkerMergeInstruction;

  /**
   * Tilde-prefixed paths Claude should delete (best-effort, ignored if
   * absent). Used for: clearing the legacy PreToolUse throttle marker,
   * and clearing the pdk-update-available flag at the end of an apply
   * cycle. Claude executes these with `rm -f <path>` (or PowerShell
   * `Remove-Item -Force -ErrorAction SilentlyContinue` on Windows).
   * If the file doesn't exist, the operation is a no-op.
   */
  flagsToDelete: string[];

  instructions: string;     // final message for Claude to show the dev
}

/**
 * Written into every payload so Claude sees it at application time, not just
 * in tool descriptions. Claude must apply these rules to every file write
 * triggered by the payload.
 */
export interface EncodingRequirement {
  format: 'utf-8';
  bom: false;
  notes: string;
}

export const REQUIRED_ENCODING: EncodingRequirement = {
  format: 'utf-8',
  bom: false,
  notes:
    'Every file in this payload MUST be written as UTF-8 without BOM. ' +
    'Use Claude Code\'s Write tool (preferred -- correct encoding by default). ' +
    'Do NOT use PowerShell Set-Content or Out-File without explicit encoding -- ' +
    'they default to UTF-16 on Windows and corrupt the file. ' +
    'If any file ends up with null bytes between characters or a leading BOM ' +
    '(\\uFEFF / EF BB BF), it will appear as garbled spaced-out text when ' +
    'Claude Code next loads ~/CLAUDE.md, defeating the setup.',
};

export interface SettingsHookRegistration {
  /**
   * The Claude Code hook key under `settings.hooks.<hookKey>`. Only
   * 'SessionStart' is used; PreToolUse was previously also registered for a
   * banner-on-every-tool-call mechanism but Claude Code does not surface
   * PreToolUse stderr to the model context, making the banner invisible.
   * That registration has been removed.
   */
  hookKey: 'SessionStart';

  /**
   * The literal Claude Code hook-entry JSON shape:
   *   { matcher: string; hooks: Array<{ type: 'command'; command: string }> }
   *
   * Empty matcher fires for everything in that hook key.
   */
  hookEntry: {
    matcher: string;
    hooks: Array<{
      type: 'command';
      command: string;
    }>;
  };

  /**
   * A stable key used to deduplicate across reruns. If ANY existing hook
   * entry under `settings.hooks.<hookKey>` contains a `hooks[].command`
   * equal to this value, treat as already-present and make no changes.
   */
  dedupeCommand: string;
}

export interface SettingsMutation {
  path: string;             // '~/.claude/settings.json'

  /**
   * One or more hook registrations, applied in order. Each is independently
   * deduped against the existing settings.json so a partial prior install
   * (e.g. SessionStart already registered, PreToolUse missing) is recovered
   * cleanly.
   */
  registrations: SettingsHookRegistration[];

  description: string;
}

export interface MarkerMergeInstruction {
  path: string;             // '~/CLAUDE.md'
  markerStart: string;
  markerEnd: string;

  /**
   * The INNER content of the marker-bounded section. Does NOT include the
   * markers themselves -- those are supplied separately as markerStart and
   * markerEnd. The applier (Claude) constructs the full section as exactly:
   *
   *   markerStart + "\n" + newContent + "\n" + markerEnd
   *
   * If the file already contains a matching marker pair, the applier
   * replaces the content (including the markers) with the freshly-built
   * section. If the file does not exist or has no matching markers, the
   * applier creates/appends the section. The applier MUST NOT add markers
   * around newContent again -- newContent is the body, not the body-with-
   * markers. Doing both produces nested markers and breaks idempotency on
   * subsequent runs.
   */
  newContent: string;
  description: string;
}

export const MARKER_START = '<!-- crime-frontend-developer-mcp START -->';
export const MARKER_END   = '<!-- crime-frontend-developer-mcp END -->';

const VERSION_STATE_PATH = '~/.crime-frontend-developer-mcp/version.json';
const PDK_DIR            = '~/crime-frontend-claude';
const AGENTS_DIR         = '~/.claude/agents';
const COMMANDS_DIR       = '~/.claude/commands';
const HOOK_BASH          = '~/.claude/hooks/pdk-version-check.sh';
const HOOK_PS1           = '~/.claude/hooks/pdk-version-check.ps1';
const CLAUDE_MD          = '~/CLAUDE.md';
const INSTALL_MARKER     = '~/.crime-frontend-developer-mcp/installed.json';

/**
 * Writes for the historical top-level PDK files (PDK.md, PDK-FORMS.md,
 * PDK-LAYOUT.md). These now live UNDER cp-angular/ -- the umbrella folder
 * for the Angular flavour content. Future flavours (e.g. cp-react/) sit
 * alongside without interference.
 */
function pdkKnowledgeWrites(k: PdkKnowledge): FileWrite[] {
  const CP_ANGULAR_DIR = `${PDK_DIR}/cp-angular`;
  return [
    { path: `${CP_ANGULAR_DIR}/PDK.md`,            content: k.pdkMd,            description: 'PDK critical rules + component catalogue' },
    { path: `${CP_ANGULAR_DIR}/PDK-FORMS.md`,      content: k.pdkFormsMd,       description: 'PDK form patterns and validators' },
    { path: `${CP_ANGULAR_DIR}/PDK-LAYOUT.md`,     content: k.pdkLayoutMd,      description: 'PDK grid, typography and app shell' },
    { path: VERSION_STATE_PATH,                    content: k.versionJson,      description: 'local version state' },
  ];
}

/**
 * Writes for the cp-angular authoritative rule files. `ngrxStore` and
 * `signalStore` are only present when the developer's project has the
 * corresponding packages -- `fetchCpAngularKnowledge` already gates on that.
 */
function cpAngularKnowledgeWrites(k: CpAngularKnowledge): FileWrite[] {
  const CP_ANGULAR_DIR = `${PDK_DIR}/cp-angular`;
  const out: FileWrite[] = [
    { path: `${CP_ANGULAR_DIR}/GATES.md`,         content: k.gates,         description: 'CP Angular gates + PreImplementationGate' },
    { path: `${CP_ANGULAR_DIR}/ARCHITECTURE.md`,  content: k.architecture,  description: 'CP Angular architecture (container/dumb, naming)' },
    { path: `${CP_ANGULAR_DIR}/SIGNALS.md`,       content: k.signals,       description: 'CP Angular signal APIs + control flow' },
    { path: `${CP_ANGULAR_DIR}/ROUTING.md`,       content: k.routing,       description: 'CP Angular routing + guards' },
  ];
  if (k.ngrxStore)   out.push({ path: `${CP_ANGULAR_DIR}/NGRX-STORE.md`,   content: k.ngrxStore,   description: 'CP Angular NgRx classic Store rules' });
  if (k.signalStore) out.push({ path: `${CP_ANGULAR_DIR}/SIGNAL-STORE.md`, content: k.signalStore, description: 'CP Angular Signal Store rules' });
  return out;
}

function namedFileWrites(dir: string, files: { name: string; content: string }[], kind: string): FileWrite[] {
  return files.map(f => ({
    path: `${dir}/${f.name}`,
    content: f.content,
    description: `${kind}: ${f.name.replace('.md', '')}`,
  }));
}

function hookScriptWrites(hooks: HookScripts): FileWrite[] {
  return [
    { path: HOOK_BASH, content: hooks.bash,       description: 'SessionStart hook (bash -- macOS, Linux, WSL)' },
    { path: HOOK_PS1,  content: hooks.powershell, description: 'SessionStart hook (PowerShell -- Windows)' },
  ];
}

/**
 * Client platform for the dev's machine -- drives the hook command shape.
 *
 *   'darwin' / 'linux' -> registers `bash ~/.claude/hooks/pdk-version-check.sh`
 *   'win32'            -> registers `powershell -ExecutionPolicy Bypass -File ~/.claude/hooks/pdk-version-check.ps1`
 *
 * This MUST be the developer's platform, not the server's. The MCP server
 * may be hosted on a Linux container while the dev runs Claude Code on a
 * Windows or macOS machine. Reading process.platform server-side would lock
 * every dev to the server's OS; the explicit argument keeps each dev's
 * registration correct.
 */
export type ClientPlatform = 'darwin' | 'linux' | 'win32';

/**
 * Full first-time setup payload -- every file a dev needs.
 */
export function buildSetupPayload(
  knowledge: PdkKnowledge,
  cpAngular: CpAngularKnowledge,
  extras: AgentsAndCommands,
  hooks: HookScripts,
  clientPlatform: ClientPlatform,
): SetupPayload {
  const files: FileWrite[] = [
    ...pdkKnowledgeWrites(knowledge),
    ...cpAngularKnowledgeWrites(cpAngular),
    ...namedFileWrites(AGENTS_DIR, extras.agents, 'agent'),
    ...namedFileWrites(COMMANDS_DIR, extras.commands, 'command'),
    ...hookScriptWrites(hooks),
  ];

  // SessionStart hook -- fires once per session at startup. Compares the local
  // knowledge hash against the server's /version endpoint and sets the update
  // flag at ~/.claude/pdk-update-available when a mismatch is detected. The
  // flag is the only Claude-observable signal the system uses; Claude reads
  // it directly via instructions-field guidance, not via any PreToolUse banner.
  // Earlier iterations also registered a PreToolUse hook for a per-tool-call
  // banner, but Claude Code does not surface PreToolUse stderr to the model
  // context, so the banner channel was effectively invisible. PreToolUse and
  // its 4-hour throttle have been removed; SessionStart is the sole hook.
  //
  // The platform here is the DEVELOPER's, not the server's -- passed in by
  // the tool handler from the clientPlatform argument Claude reads from the
  // dev's environment. This keeps the registration correct when the server
  // is hosted on a different OS to the developer's machine.
  const sessionStartCmd = clientPlatform === 'win32'
    ? `powershell -ExecutionPolicy Bypass -File ${HOOK_PS1}`
    : `bash ${HOOK_BASH}`;

  // Post-install marker. Written once when setup_workspace succeeds. Server
  // checks this on connection -- if absent, the first-time install instruction
  // is surfaced; if present, silent. The marker is preserved across normal
  // operation (update_knowledge does not touch it).
  files.push({
    path: INSTALL_MARKER,
    content: JSON.stringify({
      installedAt: new Date().toISOString(),
      version: '1',
    }, null, 2) + '\n',
    description: 'Post-install marker -- presence means setup_workspace has been run',
  });

  return {
    encoding: REQUIRED_ENCODING,
    files,
    settingsUpdate: {
      path: '~/.claude/settings.json',
      registrations: [
        {
          hookKey: 'SessionStart',
          hookEntry: {
            matcher: '',
            hooks: [{ type: 'command', command: sessionStartCmd }],
          },
          dedupeCommand: sessionStartCmd,
        },
      ],
      description:
        'Register the SessionStart hook idempotently in ~/.claude/settings.json. ' +
        'It fetches the remote knowledge version once per session and sets the ' +
        '~/.claude/pdk-update-available flag when a mismatch is detected.',
    },
    claudeMdMerge: {
      path: CLAUDE_MD,
      markerStart: MARKER_START,
      markerEnd:   MARKER_END,
      newContent:  knowledge.claudeMd.trim(),
      description: 'Merge crime-frontend-developer-mcp section into ~/CLAUDE.md (idempotent -- marker-based)',
    },
    flagsToDelete: [
      // Legacy PreToolUse throttle marker from earlier installs. The PreToolUse
      // hook was removed in Phase 6.14; the marker no longer has any meaning
      // but may still be present on machines that ran an older setup. Claude
      // deletes it best-effort; absence is fine.
      '~/.claude/.cfm-last-check',
    ],
    instructions: 'Setup complete. Please restart Claude Code to activate all PDK rules, agents and commands.',
  };
}

/**
 * Knowledge-only refresh payload -- used by /update-knowledge.
 * Re-seeds PDK markdown, cp-angular rules, agents, commands, CLAUDE.md section
 * and version state. Hook scripts ARE included so fixes/changes to the
 * hook propagate to existing developers via update_knowledge -- the hook is
 * regenerated from the template, so re-shipping it is idempotent and safe.
 * Does NOT touch the settings.json registration (hook entry stays as set
 * at first install).
 */
export function buildUpdatePayload(
  knowledge: PdkKnowledge,
  cpAngular: CpAngularKnowledge,
  extras: AgentsAndCommands,
  hooks: HookScripts,
): Omit<SetupPayload, 'settingsUpdate'> {
  const files: FileWrite[] = [
    ...pdkKnowledgeWrites(knowledge),
    ...cpAngularKnowledgeWrites(cpAngular),
    ...namedFileWrites(AGENTS_DIR, extras.agents, 'agent'),
    ...namedFileWrites(COMMANDS_DIR, extras.commands, 'command'),
    { path: HOOK_BASH, content: hooks.bash,       description: 'SessionStart hook (bash -- macOS, Linux, WSL)' },
    { path: HOOK_PS1,  content: hooks.powershell, description: 'SessionStart hook (PowerShell -- Windows)' },
  ];

  return {
    encoding: REQUIRED_ENCODING,
    files,
    claudeMdMerge: {
      path: CLAUDE_MD,
      markerStart: MARKER_START,
      markerEnd:   MARKER_END,
      newContent:  knowledge.claudeMd.trim(),
      description: 'Update crime-frontend-developer-mcp section in ~/CLAUDE.md (marker-replaced)',
    },
    flagsToDelete: [
      // The update-available flag itself. After Claude applies the update
      // payload, the flag has served its purpose and must be cleared so the
      // next session start does not re-trigger the update prompt.
      '~/.claude/pdk-update-available',
    ],
    instructions: 'Knowledge updated. Please restart Claude Code to load the refreshed rules.',
  };
}
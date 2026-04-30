/**
 * Hook script templates — bash + PowerShell.
 *
 * The script runs once per Claude Code session, fired by the SessionStart
 * hook registered in ~/.claude/settings.json. Its job:
 *
 *   - Surface the install nudge to stderr if ~/.crime-frontend-developer-mcp/installed.json
 *     is missing (workspace not yet set up).
 *   - Fetch the remote knowledge version from {{VERSION_URL}}, compare against
 *     the local ~/.crime-frontend-developer-mcp/version.json, and touch
 *     ~/.claude/pdk-update-available when they differ.
 *   - Log to ~/.crime-frontend-developer-mcp/hook.log on every run.
 *
 * The flag is only ever cleared by applyUpdatePayload (in update_knowledge).
 * The hook itself never deletes the flag — once an update is detected, the
 * developer keeps seeing the signal until they apply the refresh, even if the
 * remote rolls back briefly.
 *
 * History: an earlier iteration also registered a PreToolUse hook for a
 * banner-on-every-tool-call mechanism. Claude Code does not surface PreToolUse
 * stderr to the model context, so the banner channel was effectively invisible
 * to Claude. PreToolUse and its 4-hour throttle have been removed; SessionStart
 * is the sole hook. Claude detects pending updates by reading the flag file
 * directly, per the instructions field on the MCP server.
 *
 * Both scripts:
 *   - Always exit 0 (never block sessions)
 *   - Are silent on network failure (just log to ~/.crime-frontend-developer-mcp/hook.log)
 *   - Take no arguments — there is only one mode now
 */

export const HOOK_SCRIPT_TEMPLATE_SH = String.raw`#!/usr/bin/env bash
# crime-frontend-developer-mcp version hook — DO NOT EDIT
# Managed by the crime-frontend-developer-mcp plugin. Changes will be overwritten on next setup/update.
set +e

VERSION_URL="{{VERSION_URL}}"
LOCAL_VERSION="$HOME/.crime-frontend-developer-mcp/version.json"
INSTALL_MARKER="$HOME/.crime-frontend-developer-mcp/installed.json"
FLAG_FILE="$HOME/.claude/pdk-update-available"
LOG_FILE="$HOME/.crime-frontend-developer-mcp/hook.log"

log() { echo "[$(date -Iseconds)] [session-start] $*" >> "$LOG_FILE" 2>/dev/null; }

mkdir -p "$(dirname "$LOCAL_VERSION")" "$(dirname "$FLAG_FILE")" 2>/dev/null

# Install nudge if the developer has never run setup_workspace. Cheap file
# existence check — runs before the version fetch so the user sees the nudge
# even if the network is unreachable.
#
# When the workspace is not installed, the install nudge IS the signal -- there
# is no installed knowledge to compare versions against, so the update flag
# would be meaningless. Exit here without touching the flag. (The bug this
# guards against: an absent version.json compared to any non-empty remote hash
# always differs, which would falsely set the update flag on every fresh-install
# session.)
if [ ! -f "$INSTALL_MARKER" ]; then
  echo "[crime-frontend-developer-mcp] Workspace not yet set up - run /setup-workspace to initialise." >&2
  log "workspace not installed -- skipping version check"
  exit 0
fi

REMOTE_JSON=$(curl -fsSL --max-time 5 "$VERSION_URL" 2>/dev/null)
if [ -z "$REMOTE_JSON" ]; then
  log "version fetch failed from $VERSION_URL"
  exit 0
fi

REMOTE_HASH=$(echo "$REMOTE_JSON" | grep -o '"hash":[[:space:]]*"[^"]*"' | head -1 | cut -d'"' -f4)
if [ -z "$REMOTE_HASH" ]; then
  log "could not parse remote hash"
  exit 0
fi

LOCAL_HASH=""
if [ -f "$LOCAL_VERSION" ]; then
  LOCAL_HASH=$(grep -o '"hash":[[:space:]]*"[^"]*"' "$LOCAL_VERSION" 2>/dev/null | head -1 | cut -d'"' -f4)
fi

# Mirror current remote-vs-local state into the flag — but never delete the
# flag here. applyUpdatePayload (in update_knowledge) is the only thing that
# clears it.
if [ "$REMOTE_HASH" != "$LOCAL_HASH" ]; then
  touch "$FLAG_FILE"
  log "update available - remote=$REMOTE_HASH local=$LOCAL_HASH"
fi

exit 0
`;

export const HOOK_SCRIPT_TEMPLATE_PS1 = String.raw`# crime-frontend-developer-mcp version hook - DO NOT EDIT
# Managed by the crime-frontend-developer-mcp plugin. Changes will be overwritten on next setup/update.

$ErrorActionPreference = 'SilentlyContinue'

$VersionUrl    = '{{VERSION_URL}}'
$LocalVersion  = Join-Path $HOME '.crime-frontend-developer-mcp\version.json'
$InstallMarker = Join-Path $HOME '.crime-frontend-developer-mcp\installed.json'
$FlagFile      = Join-Path $HOME '.claude\pdk-update-available'
$LogFile       = Join-Path $HOME '.crime-frontend-developer-mcp\hook.log'

New-Item -ItemType Directory -Force -Path (Split-Path $LocalVersion) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path $FlagFile) | Out-Null

function Write-PdkLog {
  param([string]$Message)
  try {
    $ts = Get-Date -Format o
    Add-Content -Path $LogFile -Value ('[' + $ts + '] [session-start] ' + $Message)
  } catch {}
}

# Install nudge if marker missing.
# When the workspace is not installed, the install nudge IS the signal -- there
# is no installed knowledge to compare versions against, so the update flag
# would be meaningless. Exit here without touching the flag. (Guards against
# an absent version.json producing a perpetual false-positive on the flag.)
if (-not (Test-Path $InstallMarker)) {
  [Console]::Error.WriteLine('[crime-frontend-developer-mcp] Workspace not yet set up - run /setup-workspace to initialise.')
  Write-PdkLog 'workspace not installed -- skipping version check'
  exit 0
}

try {
  $remote = Invoke-RestMethod -Uri $VersionUrl -TimeoutSec 5 -ErrorAction Stop
  $remoteHash = $remote.hash
} catch {
  Write-PdkLog ('version fetch failed from ' + $VersionUrl)
  exit 0
}

if (-not $remoteHash) {
  Write-PdkLog 'could not parse remote hash'
  exit 0
}

$localHash = $null
if (Test-Path $LocalVersion) {
  try {
    $localHash = (Get-Content $LocalVersion -Raw | ConvertFrom-Json).hash
  } catch {}
}

# Mirror current remote-vs-local state - but never delete the flag here.
# applyUpdatePayload is the only path that clears it.
if ($remoteHash -ne $localHash) {
  New-Item -ItemType File -Force -Path $FlagFile | Out-Null
  Write-PdkLog ('update available - remote=' + $remoteHash + ' local=' + $localHash)
}

exit 0
`;

export interface HookScripts {
  bash: string;
  powershell: string;
}

export function buildHookScripts(versionUrl: string): HookScripts {
  return {
    bash:       HOOK_SCRIPT_TEMPLATE_SH.replace('{{VERSION_URL}}', versionUrl),
    powershell: HOOK_SCRIPT_TEMPLATE_PS1.replace('{{VERSION_URL}}', versionUrl),
  };
}
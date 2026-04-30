#!/usr/bin/env node
/**
 * crime-frontend-developer-mcp -- entry point.
 *
 * Transport mode is chosen by CRIME_MCP_MODE env var:
 *   dev  -> SSE on http://localhost:3000/sse (local dev testing)
 *   prod -> SSE on configured PORT (hosted deployment)
 *  (empty) -> stdio subprocess mode (legacy; not used in plugin model)
 *
 * No local filesystem writes happen here -- the server is transport-agnostic
 * about its host. All seeding of the dev's machine flows through the
 * setup_workspace and update_knowledge tools.
 *
 * The versionLoader wires the SSE /version endpoint so the SessionStart hook
 * on the dev machine can poll this server for the current knowledge hash.
 *
 * OAuth is enabled when GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET
 * and OAUTH_BASE_URL are set. Otherwise the server runs without auth --
 * fine for stdio, fine for dev-mode local testing without the browser flow.
 */

import { createServer, AuthStore, loadOAuthConfigFromEnv } from 'crime-mcp-register';
import type { AuthDeps } from 'crime-mcp-register';
import { pdkTools } from './tools/pdk-tools';
import { setupWorkspaceTool } from './tools/setup-workspace';
import { updateKnowledgeTool } from './tools/update-knowledge';
import { testElicitationTool } from './tools/_test-elicitation';
import { gateIntakeTool } from './tools/gate-intake';
import { setupPdkPrompt, updateKnowledgePrompt } from './prompts/setup-pdk';
import { loadVersionJson } from './setup/version-loader';

const DESCRIPTION =
  'Live access to the CP Platform Design Kit (@cpp/pdk). ' +
  'Use this server for any work in Angular applications where @cpp/pdk is installed. ' +
  'Provides component source, selectors, inputs, outputs, validators, documentation and examples. ' +
  'Always query this server before implementing any UI element -- never rely on training data for PDK.';

/**
 * Server `instructions` -- injected into the model's system prompt every turn
 * via the MCP initialize-response. Claude Code documentation confirms this
 * field is supported and surfaces to the model (NOT the terminal UI).
 *
 * Tone is deliberately strong because the cost of skipping the install check
 * is concrete: code that violates PDK conventions, invents validators that
 * don't exist, imports from wrong paths. The danger is named explicitly so
 * Claude does not treat the check as boilerplate.
 *
 * NOTE: there is no UI-level mechanism to push a banner on connect. Claude
 * Code's `channels` capability could do that but requires the user to launch
 * with --channels (opt-in). We rely on the system-prompt path which works for
 * every user without flags.
 */
const INSTRUCTIONS = `\
SUBAGENT EXEMPTION: Subagents invoked via the Agent tool ignore this entirely; proceed with assigned task.

TOP-LEVEL CONVERSATION ONLY -- first action of the session, before any other tool call:

Determine TWO pieces of state in this order:
  1. Read ~/.crime-frontend-developer-mcp/installed.json. Success = INSTALLED. ENOENT = NOT_INSTALLED.
  2. Bash: test -f ~/.claude/pdk-update-available && echo PENDING || echo NONE. Existence is the entire signal -- do NOT Read or cat the file.

Then act on the combination:

  NOT_INSTALLED          -> call setup_workspace, apply its payload, then STOP (see STOP RULE below).
  INSTALLED  + NONE      -> proceed normally with the developer's request.
  INSTALLED  + PENDING   -> tell developer an update is available; ASK apply now or later.
                              apply now -> call update_knowledge, apply its payload, then STOP (see STOP RULE below).
                              later     -> proceed normally; do not check the flag again this session.

STOP RULE (applies after setup_workspace OR update_knowledge has its payload fully applied):
  STOP. The session ends here. Do NOT continue with the developer's original request. Do NOT read GATES.md, spawn subagents, or call any other tool. Tell the developer the work is complete and they must restart Claude Code, then yield. Even partial work in this session would use stale rule state from before the apply landed. This rule is non-negotiable -- it applies even if the developer's original request seemed urgent or important.

Tool selection is NOT interchangeable: setup_workspace is for NOT_INSTALLED only; update_knowledge is for INSTALLED + PENDING only. Each tool's description states its precondition. Follow the apply procedure in each tool's description precisely.`;

async function start(): Promise<void> {
  const oauthConfig = loadOAuthConfigFromEnv();
  let authDeps: AuthDeps | undefined;

  if (oauthConfig) {
    const store = new AuthStore();
    store.start();
    authDeps = { store, config: oauthConfig };
    console.error(`[crime-frontend-developer-mcp] OAuth enabled -- base URL: ${oauthConfig.baseUrl}`);
  } else {
    console.error('[crime-frontend-developer-mcp] OAuth disabled -- set GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET, OAUTH_BASE_URL to enable');
  }

  await createServer({
    name: 'crime-frontend-developer-mcp',
    version: '1.0.0',
    description: DESCRIPTION,
    instructions: INSTRUCTIONS,
    tools: [
      ...pdkTools,
      setupWorkspaceTool,
      updateKnowledgeTool,
      gateIntakeTool,
      testElicitationTool,
    ],
    prompts: [
      setupPdkPrompt,
      updateKnowledgePrompt,
    ],
    transport: {
      versionLoader: loadVersionJson,
      auth: authDeps,
      // Enforce Bearer auth on /sse + /messages whenever OAuth is configured.
      // Without OAuth configured we leave /sse open -- that's the local stdio
      // / no-auth dev path, unchanged from before.
      enforceAuth: Boolean(authDeps),
    },
  });
}

start().catch(err => {
  console.error('Failed to start crime-frontend-developer-mcp:', err);
  process.exit(1);
});
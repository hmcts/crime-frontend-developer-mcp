/**
 * MCP slash-command prompts.
 *
 * These appear in Claude Code's slash command menu the moment the server
 * is connected — no local files needed to discover them.
 *
 * NOTE on prompt design after Phase 5.3+:
 *   The tools (setup_workspace, update_knowledge) write payloads DIRECTLY
 *   to disk inside their handlers via apply-payload.ts. Claude no longer
 *   needs Write/Edit instructions for files, hook scripts, settings.json,
 *   or CLAUDE.md merges. The prompts therefore just instruct Claude to:
 *     1. Read package.json to detect @ngrx/store and @ngrx/signals
 *     2. Call the tool with those flags as 'true'/'false' strings
 *     3. Surface the returned `instructions` to the developer
 *
 * The post-install marker at ~/.crime-frontend-developer-mcp/installed.json
 * is written by setup_workspace and preserved across updates. Its presence
 * (or absence) controls whether the server prompts the developer to run
 * setup on connect — see ~/.../tools/setup-workspace.ts and apply-payload.ts.
 *
 * SOLID:
 *   - One responsibility per prompt — setup bootstraps, update-knowledge refreshes
 *   - Tool-as-source-of-truth: prompts trigger the tool, tool does the work
 */

import { definePrompt } from 'crime-mcp-register';

export const setupPdkPrompt = definePrompt({
  name: 'setup-workspace',
  description: 'Set up the Crime Frontend Developer workspace — first-time installation. Run this once after installing the plugin.',
  handler: async () => ({
    description: 'Trigger first-time workspace setup',
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: [
            'Please set up my Crime Frontend Developer workspace.',
            '',
            '1. Read my project\'s `package.json` (both `dependencies` AND `devDependencies`).',
            '2. Determine whether `@ngrx/store` is installed and whether `@ngrx/signals` is installed.',
            '3. Call the `setup_workspace` tool with:',
            '     - `hasNgrxStore: "true"` if @ngrx/store is present, otherwise `"false"`',
            '     - `hasNgrxSignals: "true"` if @ngrx/signals is present, otherwise `"false"`',
            '   Pass these as STRING values, not booleans. The MCP client does not reliably pass booleans.',
            '',
            'The tool writes all files directly to disk — you do NOT need to call Write afterward.',
            '',
            'When the tool returns, show me the `instructions` message and ask me to restart Claude Code.',
          ].join('\n'),
        },
      },
    ],
  }),
});

export const updateKnowledgePrompt = definePrompt({
  name: 'update-knowledge',
  description: 'Apply available Crime Frontend Developer knowledge update — refreshes rules, agents and commands.',
  handler: async () => ({
    description: 'Apply the available knowledge update',
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: [
            'Please refresh my Crime Frontend Developer knowledge base.',
            '',
            '1. Read my project\'s `package.json` (both `dependencies` AND `devDependencies`).',
            '2. Determine whether `@ngrx/store` is installed and whether `@ngrx/signals` is installed.',
            '3. Call the `update_knowledge` tool with:',
            '     - `hasNgrxStore: "true"` if @ngrx/store is present, otherwise `"false"`',
            '     - `hasNgrxSignals: "true"` if @ngrx/signals is present, otherwise `"false"`',
            '   Pass these as STRING values, not booleans.',
            '',
            'The tool writes all files directly to disk and clears the update-available flag — you do NOT need to call Write or rm afterward.',
            '',
            'When the tool returns, show me the `instructions` message and ask me to restart Claude Code.',
          ].join('\n'),
        },
      },
    ],
  }),
});

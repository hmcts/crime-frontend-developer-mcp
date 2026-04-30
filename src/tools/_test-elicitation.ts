/**
 * _test_elicitation -- demonstrates the elicitOrFallback round-trip.
 *
 * Sends a small elicitation request via elicitOrFallback. The fallback
 * returns a fixed set of "default" values plus a Markdown intake block
 * the developer can read in chat to see what the conversational
 * fallback looks like.
 *
 * Returns a clear breakdown of:
 *   - whether the elicitation path or the fallback path was taken
 *   - the resolved values (same shape regardless of path)
 *   - if fallback was used: WHY (decline, cancel, no support)
 *   - the Markdown intake the user would see in the real gate_intake tool
 *     when fallback fires
 *
 * Run this on CLI Claude Code AND in the VS Code extension to confirm:
 *   - CLI:    source = 'elicitation' (form rendered, user filled or declined)
 *   - VSCode: source = 'fallback'     (auto-declined, defaults used)
 *
 * Both should return a successful result -- never throw, never error.
 *
 * Remove this tool once the real gate_intake_* tools land in v0.3.
 */

import { defineTool, elicitOrFallback, clientSupportsElicitation } from 'crime-mcp-register';
import type { ElicitSchema } from 'crime-mcp-register';

// The schema we send via elicitation. Same shape as a real gate intake
// would use -- one field per primitive type.
const TEST_SCHEMA: ElicitSchema = {
  type: 'object',
  properties: {
    useExternalTemplate: {
      type: 'boolean',
      description: 'Use an external template file (uncheck for inline)',
      default: true,
    },
    formApproach: {
      type: 'string',
      enum: ['reactive', 'template-driven'],
      default: 'reactive',
      description: 'Which form approach? (reactive uses FormGroup; template-driven uses ngModel)',
    },
    validators: {
      type: 'array',
      description: 'Which validators apply? (multi-select)',
      items: {
        type: 'string',
        enum: ['required', 'email', 'minLength', 'maxLength', 'pattern'],
      },
    },
    componentName: {
      type: 'string',
      description: 'Component name (kebab-case, e.g. defendant-details-form)',
      default: 'my-form',
    },
    pageSize: {
      type: 'integer',
      description: 'Default page size for table results',
      default: 10,
      minimum: 1,
      maximum: 100,
    },
  },
  required: ['useExternalTemplate', 'formApproach', 'componentName'],
};

// What we use when elicitation doesn't accept. Includes both the values
// AND a Markdown block representing the conversational intake the developer
// would fill in chat. In the real gate tool, the values default to the
// same things, but the Markdown is what the user actually sees.
function getFallback() {
  return {
    useExternalTemplate: true,
    formApproach: 'reactive' as const,
    validators: ['required'] as string[],
    componentName: 'my-form',
    pageSize: 10,
  };
}

const FALLBACK_MARKDOWN = `
**Test elicitation -- fallback intake (this is what VS Code users would see):**

This is a test schema. In the real gate_intake tool you would reply with
your answers in one message:

1. **Template format** (default: external) -- reply: \`inline\` or \`external\`
2. **Form approach** (default: reactive) -- reply: \`reactive\` or \`template-driven\`
3. **Validators** -- reply with any of: required, email, minLength, maxLength, pattern (comma-separated)
4. **Component name** (default: my-form) -- reply: kebab-case name
5. **Page size** (default: 10, range 1-100) -- reply: integer

In this diagnostic test, the tool used the listed defaults and didn't actually need your reply.
`.trim();

export const testElicitationTool = defineTool({
  name: '_test_elicitation',
  description:
    'DIAGNOSTIC: Demonstrates the elicitOrFallback round-trip. ' +
    'Call this when the developer asks to "test elicitation" or "verify the form primitive". ' +
    'On clients that render elicitation (CLI Claude Code), the developer sees an interactive form. ' +
    'On clients that auto-decline (VS Code extension), the developer sees nothing and the fallback path runs silently. ' +
    'Either way the tool returns a successful result with the resolved values plus diagnostic info about which path was taken. ' +
    'No side effects.',
  inputSchema: {
    type: 'object',
    properties: {},
  },
  handler: async () => {
    const advertisedSupport = clientSupportsElicitation();

    const result = await elicitOrFallback(
      'Diagnostic test of Claude Code elicitation rendering. Fill or decline; nothing happens with the values.',
      TEST_SCHEMA,
      getFallback,
    );

    const pathDescription = (() => {
      if (result.source === 'elicitation') {
        return 'CLIENT RENDERED THE FORM. Developer filled it and accepted. Values come from the user.';
      }
      // result.source === 'fallback'
      if (result.error) {
        return `CLIENT THREW or returned an unexpected shape: "${result.error}". Values come from the fallback. Inspect rawResult to see what came back from the SDK.`;
      }
      if (result.action === 'accept') {
        return 'CLIENT RETURNED action=accept but with no content. This is a protocol oddity. Values come from the fallback. Inspect rawResult.';
      }
      if (result.action === 'decline') {
        return 'CLIENT RETURNED action=decline. Either VS Code auto-declined (no UI shown) OR the developer clicked Decline. Values come from the fallback.';
      }
      if (result.action === 'cancel') {
        return 'CLIENT RETURNED action=cancel. Developer cancelled or closed the form. Values come from the fallback.';
      }
      if (advertisedSupport) {
        return 'CLIENT THREW during elicitation despite advertising support. SDK error or unexpected response. Values come from the fallback.';
      }
      return 'CLIENT DID NOT ADVERTISE elicitation support during initialise. Skipped the round-trip. Values come from the fallback.';
    })();

    return {
      // Meta -- what the test learned about the environment
      meta: {
        clientAdvertisedElicitationSupport: advertisedSupport,
        path: result.source,
        action: result.action ?? null,
        error: result.error ?? null,
        pathDescription,
      },

      // The actual values produced by elicitOrFallback. Same shape regardless of path.
      values: result.values,

      // Raw underlying result from elicitInput, for diagnostics. Lets us
      // see exactly what the SDK gave back when the path was unexpected.
      rawResult: result.rawResult ?? null,

      // What the user would see in the real gate_intake tool when fallback fires.
      // In this diagnostic, just printed for inspection -- not actually rendered.
      markdownFallback: result.source === 'fallback' ? FALLBACK_MARKDOWN : null,

      // Confirmation prompts for the developer to answer back
      whatToCheck: [
        result.source === 'elicitation'
          ? 'You should have seen and filled an interactive form. Confirm you saw checkboxes/dropdowns/text inputs.'
          : 'You should NOT have seen any form. The fallback ran silently. Confirm nothing visible appeared.',
        'Does meta.path match your expectation (elicitation on CLI, fallback in VS Code)?',
        'Are values populated with sensible answers (either from your form or from the defaults)?',
        'If meta.error is set, paste it back so we can fix the underlying cause.',
        'rawResult shows what the SDK actually returned -- useful when path or action looks unexpected.',
      ],
    };
  },
});
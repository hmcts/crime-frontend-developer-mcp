/**
 * gate_intake -- Gate 1's structured intake for all task types.
 *
 * Replaces the conversational Q-and-A flow GATES.md previously prescribed.
 * Claude calls this tool once per Gate 1 sub-gate; the tool either elicits
 * the answers via the client's UI (CLI Claude Code 2.1.76+) or returns a
 * Markdown intake form for Claude to surface to the user (VS Code extension,
 * older clients).
 *
 * Same fall-back-on-decline contract for every task type. Same validation
 * for elicited and submitted-as-arguments answers. Same response shape
 * for the caller.
 *
 * The questions for each task type live in GATES.md as the canonical
 * reference; this file's schemas MIRROR those questions. If GATES.md
 * changes, the schemas here must be updated to match.
 *
 * Why one tool with a discriminating taskType arg (rather than per-type
 * tools): the elicit-or-fallback boilerplate is identical across the six
 * sub-gates. Having one switch-on-taskType keeps that pattern in one
 * place; six tools would mean six copies of the same wrapper code drifting
 * over time. The switch is the only branching; the rest is data.
 */

import { defineTool, elicitOrFallback } from 'crime-mcp-register';
import type { ElicitSchema } from 'crime-mcp-register';

// --- task-type-specific schemas + defaults + Markdown fallback ---------------

interface IntakeSpec {
  /** Schema sent to the client for elicitation. */
  schema: ElicitSchema;
  /** Default values used when fallback fires (filled into the Markdown too). */
  defaults: Record<string, unknown>;
  /** Markdown form Claude shows the user when the client doesn't render elicitation. */
  markdownFor: (introspection: Introspection) => string;
}

interface Introspection {
  hasNgrxStore: boolean;
  hasNgrxSignals: boolean;
  selectorPrefix: string;
  /**
   * Files matching common store-naming patterns. NOT classified -- may
   * include NgRx classic stores, Signal Stores, Signal Store features,
   * services, or unrelated files. Surfaced as hints to help the user pick
   * a path; the user (or Claude verifying just-in-time) decides what each
   * file actually is.
   */
  storeCandidatePaths: string[];
  detectedRouteFiles: string[];
}

// Container creation -- 5 questions: template, deps, routing, native HTML, extracted children
function containerSpec(intro: Introspection): IntakeSpec {
  // Data dependency options reflect what's INSTALLED in the project.
  // Candidate paths (if any) are surfaced as hints in the existingStorePath
  // description, NOT used to gate the option's availability -- a glob match
  // doesn't reliably classify a file's type, so we don't treat candidates
  // as proof of an "existing signal store."
  const depsEnum = ['none', 'service-only'];
  if (intro.hasNgrxStore) depsEnum.push('ngrx-store');
  if (intro.hasNgrxSignals) {
    depsEnum.push('existing-signal-store', 'new-signal-store', 'new-signal-store-feature');
  }

  return {
    schema: {
      type: 'object',
      properties: {
        templateFormat: {
          type: 'string',
          enum: ['inline', 'external'],
          default: 'external',
          description: 'Template format for the container',
        },
        dataDependencies: {
          type: 'string',
          enum: depsEnum,
          default: 'none',
          description: 'What does the container depend on? (signal store options reflect what is installed)',
        },
        existingStorePath: {
          type: 'string',
          description:
            intro.storeCandidatePaths.length > 0
              ? `If existing-signal-store: which path? CANDIDATE FILES (may include non-stores -- verify): ${intro.storeCandidatePaths.join(', ')}`
              : 'If existing-signal-store: full path to the store file',
          default: '',
        },
        newStoreLocation: {
          type: 'string',
          description: 'If new-signal-store or new-signal-store-feature: store name + folder location (e.g. "witness-register at src/app/features/witness-register/store")',
          default: '',
        },
        addRoute: {
          type: 'boolean',
          default: true,
          description: 'Add this container as a route?',
        },
        routeFile: {
          type: 'string',
          description:
            intro.detectedRouteFiles.length > 0
              ? `Which route file? Detected: ${intro.detectedRouteFiles.join(', ')}`
              : 'Path to route file (e.g. src/app/app.routes.ts)',
          default: intro.detectedRouteFiles[0] ?? '',
        },
        routePath: {
          type: 'string',
          description: 'Route URL path (e.g. /witness-register/defendant-details)',
          default: '',
        },
        routeNesting: {
          type: 'string',
          enum: ['top-level', 'child'],
          default: 'child',
          description: 'Top-level route or child of an existing route?',
        },
        nativeHtmlBeyondShell: {
          type: 'string',
          description:
            'Native HTML elements beyond <h1> and <pdk-error-summary>. Each becomes a presentation component sub-gate. Empty = none.',
          default: '',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else the gate questions did not capture (optional)',
          default: '',
        },
      },
      required: ['templateFormat', 'dataDependencies', 'addRoute'],
    },
    defaults: {
      templateFormat: 'external',
      dataDependencies: 'none',
      existingStorePath: '',
      newStoreLocation: '',
      addRoute: true,
      routeFile: intro.detectedRouteFiles[0] ?? '',
      routePath: '',
      routeNesting: 'child',
      nativeHtmlBeyondShell: '',
      extraNotes: '',
    },
    markdownFor: (i) => `
## Gate 1 — Container creation intake

I detected the following from your project:
- Selector prefix: \`${i.selectorPrefix}\`
- NgRx Store installed: ${i.hasNgrxStore ? 'yes' : 'no'}
- NgRx Signals installed: ${i.hasNgrxSignals ? 'yes' : 'no'}
- Store candidate files (NOT classified -- may include classic stores, signal stores, signal store features, services, or unrelated files): ${i.storeCandidatePaths.length > 0 ? i.storeCandidatePaths.join(', ') : 'none found'}
- Route files: ${i.detectedRouteFiles.length > 0 ? i.detectedRouteFiles.join(', ') : 'none detected'}

Please reply with the answers below. Defaults shown — confirm or correct each:

1. **Template format** — \`inline\` or \`external\`  _(default: external)_
2. **Data/logic dependencies** — one of: \`none\`, \`service-only\`${i.hasNgrxStore ? ', `ngrx-store`' : ''}${i.hasNgrxSignals ? ', `existing-signal-store`, `new-signal-store`, `new-signal-store-feature`' : ''}
3. **If existing-signal-store**: which path? ${i.storeCandidatePaths.length > 0 ? `_(candidates listed above -- confirm or specify a different path)_` : ''}
4. **If new-signal-store or feature**: name + folder?
5. **Add as a route?** \`yes\` or \`no\`  _(default: yes)_
6. **Route file** — which file? ${i.detectedRouteFiles.length > 0 ? `_(detected: ${i.detectedRouteFiles[0]})_` : ''}
7. **Route path** — e.g. \`/witness-register/defendant-details\`
8. **Route nesting** — \`top-level\` or \`child\`  _(default: child)_
9. **Native HTML beyond shell** — list elements (each becomes a presentation component sub-gate), or write \`none\`
10. **Anything else?** (optional, free-text)

Reply in one message; I'll then re-validate via the gate_intake tool.
`.trim(),
  };
}

// Presentation component creation -- 3 questions: template, native HTML, inputs/outputs
function presentationSpec(intro: Introspection): IntakeSpec {
  return {
    schema: {
      type: 'object',
      properties: {
        templateFormat: {
          type: 'string',
          enum: ['inline', 'external'],
          default: 'external',
          description: 'Template format',
        },
        nativeHtmlElements: {
          type: 'string',
          description:
            'Which native HTML elements will the template contain? (presentation components CAN contain native HTML — informational, not gating)',
          default: '',
        },
        inputsOutputs: {
          type: 'string',
          description: 'Inputs and outputs the component exposes (free-text — name, type, purpose)',
          default: '',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else (optional)',
          default: '',
        },
      },
      required: ['templateFormat'],
    },
    defaults: {
      templateFormat: 'external',
      nativeHtmlElements: '',
      inputsOutputs: '',
      extraNotes: '',
    },
    markdownFor: (i) => `
## Gate 1 — Presentation component intake

I detected the following:
- Selector prefix: \`${i.selectorPrefix}\`

Please reply:

1. **Template format** — \`inline\` or \`external\`  _(default: external)_
2. **Native HTML elements** — what native HTML will the template contain? (informational)
3. **Inputs and outputs** — name + type + purpose for each (free-text)
4. **Anything else?** (optional)

Reply in one message; I'll re-validate via gate_intake.
`.trim(),
  };
}

// Service creation -- 2 questions: HTTP surface, scope
function serviceSpec(_intro: Introspection): IntakeSpec {
  return {
    schema: {
      type: 'object',
      properties: {
        httpSurface: {
          type: 'string',
          description: 'Endpoints + methods + request/response shapes (free-text). Use CppHttp, never HttpClient directly.',
          default: '',
        },
        scope: {
          type: 'string',
          enum: ['root', 'feature-routed', 'component'],
          default: 'root',
          description: 'providedIn: root (app-wide), feature-scoped via route providers, or component-scoped',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else (optional)',
          default: '',
        },
      },
      required: ['httpSurface', 'scope'],
    },
    defaults: {
      httpSurface: '',
      scope: 'root',
      extraNotes: '',
    },
    markdownFor: () => `
## Gate 1 — Service creation intake

Please reply:

1. **HTTP surface** — endpoints, methods (GET/POST/PUT/DELETE), request/response shapes
2. **Scope** — \`root\` (app-wide), \`feature-routed\` (provided via route), or \`component\`-scoped  _(default: root)_
3. **Anything else?** (optional)

Note: services use CppHttp, never HttpClient directly.

Reply in one message; I'll re-validate via gate_intake.
`.trim(),
  };
}

// Guard creation -- 2 questions: what it checks, which routes
function guardSpec(_intro: Introspection): IntakeSpec {
  return {
    schema: {
      type: 'object',
      properties: {
        guardCheck: {
          type: 'string',
          description: 'What does the guard check? (data presence, authentication, role, etc.)',
          default: '',
        },
        routeFile: {
          type: 'string',
          description: 'Route file the guard attaches to',
          default: '',
        },
        guardKind: {
          type: 'string',
          enum: ['canActivate', 'canActivateChild', 'canDeactivate', 'canMatch'],
          default: 'canActivate',
          description: 'Guard type',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else (optional)',
          default: '',
        },
      },
      required: ['guardCheck', 'guardKind'],
    },
    defaults: {
      guardCheck: '',
      routeFile: '',
      guardKind: 'canActivate',
      extraNotes: '',
    },
    markdownFor: () => `
## Gate 1 — Guard creation intake

Please reply:

1. **What the guard checks** — data presence, authentication, role, something else?
2. **Route file** — which route file does it attach to?
3. **Guard kind** — \`canActivate\`, \`canActivateChild\`, \`canDeactivate\`, or \`canMatch\`  _(default: canActivate)_
4. **Anything else?** (optional)

Note: always use functional guards (\`CanActivateFn\`), never class-based.

Reply in one message; I'll re-validate via gate_intake.
`.trim(),
  };
}

// Store creation -- 2 questions: store type, state shape
function storeSpec(intro: Introspection): IntakeSpec {
  const types: string[] = [];
  if (intro.hasNgrxStore) types.push('ngrx-store');
  if (intro.hasNgrxSignals) types.push('signal-store');
  if (types.length === 0) types.push('signal-store'); // pessimistic default
  return {
    schema: {
      type: 'object',
      properties: {
        storeType: {
          type: 'string',
          enum: types,
          default: types[0],
          description: 'Store type (options reflect what is installed)',
        },
        stateShape: {
          type: 'string',
          description: 'State properties + selectors / computeds the store exposes (free-text)',
          default: '',
        },
        location: {
          type: 'string',
          description: 'Where should the store sit? (folder path)',
          default: '',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else (optional)',
          default: '',
        },
      },
      required: ['storeType', 'stateShape'],
    },
    defaults: {
      storeType: types[0],
      stateShape: '',
      location: '',
      extraNotes: '',
    },
    markdownFor: (i) => `
## Gate 1 — Store creation intake

Installed: ${i.hasNgrxStore ? '@ngrx/store ' : ''}${i.hasNgrxSignals ? '@ngrx/signals' : ''}${!i.hasNgrxStore && !i.hasNgrxSignals ? 'neither (you may want to install @ngrx/signals first)' : ''}

Please reply:

1. **Store type** — ${types.join(' or ')}
2. **State shape** — properties, selectors/computeds (free-text)
3. **Location** — folder path
4. **Anything else?** (optional)

Reply in one message; I'll re-validate via gate_intake.
`.trim(),
  };
}

// Signal Store feature creation -- 3 questions: target store, feature purpose, dependencies
function signalStoreFeatureSpec(intro: Introspection): IntakeSpec {
  return {
    schema: {
      type: 'object',
      properties: {
        targetStorePath: {
          type: 'string',
          description:
            intro.storeCandidatePaths.length > 0
              ? `Target store path (which existing signalStore the feature attaches to). CANDIDATE FILES (may include non-signal-stores -- verify): ${intro.storeCandidatePaths.join(', ')}`
              : 'Target store path (which existing signalStore the feature attaches to)',
          default: '',
        },
        featurePurpose: {
          type: 'string',
          description: 'What state, computed values, methods does this feature add? (free-text)',
          default: '',
        },
        featureDependencies: {
          type: 'string',
          description:
            'Does this feature depend on state from other features in the store? If yes, which ones? (will be wired via withFeature)',
          default: '',
        },
        extraNotes: {
          type: 'string',
          description: 'Anything else (optional)',
          default: '',
        },
      },
      required: ['targetStorePath', 'featurePurpose'],
    },
    defaults: {
      targetStorePath: '',
      featurePurpose: '',
      featureDependencies: '',
      extraNotes: '',
    },
    markdownFor: (i) => `
## Gate 1 — Signal Store feature intake

Store candidate files (NOT classified -- may include classic stores, signal stores, services, or unrelated files): ${i.storeCandidatePaths.length > 0 ? i.storeCandidatePaths.join(', ') : 'none found'}

Please reply:

1. **Target store path** — which existing signalStore does this feature attach to? ${i.storeCandidatePaths.length > 0 ? `_(candidates listed above -- confirm or specify a different path)_` : ''}
2. **Feature purpose** — state, computed, methods (free-text)
3. **Feature dependencies** — does this feature depend on state from other features in the store? If yes, which?
4. **Anything else?** (optional)

Note: even if the target store seems obvious, name it explicitly. File-name similarity is not sufficient identification.

Reply in one message; I'll re-validate via gate_intake.
`.trim(),
  };
}

// --- task-type dispatch -----------------------------------------------------

type TaskType =
  | 'container'
  | 'presentation'
  | 'service'
  | 'guard'
  | 'store'
  | 'signal-store-feature';

function specFor(taskType: TaskType, introspection: Introspection): IntakeSpec {
  switch (taskType) {
    case 'container':              return containerSpec(introspection);
    case 'presentation':           return presentationSpec(introspection);
    case 'service':                return serviceSpec(introspection);
    case 'guard':                  return guardSpec(introspection);
    case 'store':                  return storeSpec(introspection);
    case 'signal-store-feature':   return signalStoreFeatureSpec(introspection);
    default: {
      const exhaustive: never = taskType;
      throw new Error(`Unknown taskType: ${exhaustive}`);
    }
  }
}

// --- the tool ---------------------------------------------------------------

export const gateIntakeTool = defineTool({
  name: 'gate_intake',
  description:
    'Gate 1 structured intake -- asks the user the questions for the declared task type, validates the answers, returns a confirmed Gate 1 spec. ' +
    'Call this AFTER Step 1.1 (declare task type), Step 1.2 (detection), Step 1.3 (project introspection: read package.json, angular.json, glob *.store.ts and route files). ' +
    'BEFORE CALLING: gather the introspection results and pass them as arguments. The tool uses them to pre-fill defaults and surface "I detected this -- correct or confirm" hints. ' +
    'TWO MODES: ' +
    '(1) First call -- pass introspection only. The tool tries elicitation (interactive form on CLI Claude Code 2.1.76+) or returns a Markdown intake form for older / non-rendering clients. ' +
    'On elicitation accept: returns { source: "elicitation", confirmedAnswers }. Use the answers; proceed to Gate 1.5 / Gate 2. ' +
    'On fallback: returns { source: "fallback", markdownIntake }. Show the markdownIntake to the user verbatim. Wait for their reply. Parse their answers into the schema for this task type (the schema mirrors GATES.md). Call gate_intake AGAIN with submittedAnswers populated. ' +
    '(2) Second call (only when fallback fired) -- pass submittedAnswers in addition to introspection. The tool validates the answers, returns { source: "submitted", confirmedAnswers }. Use them; proceed. ' +
    'WHY TWO CALLS: schema validation runs in the tool, not in Claude. This protects against drift -- the post-mortem behind this design showed Claude sometimes assumed answers; making the tool the validator prevents it. ' +
    'DO NOT skip this tool because the user prompt seemed detailed. Detailed prompts are not implicit consent to skip Gate 1. Run the tool; it surfaces what the prompt left implicit and pre-fills what introspection found.',
  inputSchema: {
    type: 'object',
    properties: {
      taskType: {
        type: 'string',
        enum: ['container', 'presentation', 'service', 'guard', 'store', 'signal-store-feature'],
        description: 'Which Gate 1 sub-gate? Match Step 1.1 / Step 1.2 declaration in GATES.md.',
      },
      hasNgrxStore: {
        type: 'string',
        enum: ['true', 'false'],
        description: '"true" if @ngrx/store is in package.json (dependencies or devDependencies)',
        default: 'false',
      },
      hasNgrxSignals: {
        type: 'string',
        enum: ['true', 'false'],
        description: '"true" if @ngrx/signals is in package.json',
        default: 'false',
      },
      selectorPrefix: {
        type: 'string',
        description: 'The "prefix" value from angular.json (used when the user might want to know it for naming context). Empty string if not a component task.',
        default: '',
      },
      storeCandidatePaths: {
        type: 'string',
        description:
          'Comma-separated list of paths from globbing common store-naming patterns ' +
          '(**/*.store.ts, **/*-store.ts, **/*signal-store*.ts) excluding node_modules. ' +
          'These are CANDIDATE files -- a glob hit does not classify the file as a Signal Store, ' +
          'an NgRx classic Store, a feature, or a service. The tool surfaces these as hints for ' +
          'the user to pick from; the user (or Claude verifying just-in-time) decides what each ' +
          'file actually is. Empty string if none found.',
        default: '',
      },
      detectedRouteFiles: {
        type: 'string',
        description: 'Comma-separated list of paths from globbing route files (app.routes.ts, **/*-routes.ts, etc., excluding node_modules). Empty string if none.',
        default: '',
      },
      submittedAnswers: {
        type: 'string',
        description:
          'JSON string of the user\'s answers, parsed by Claude from the user\'s reply to a prior fallback markdownIntake. ' +
          'Pass this on the SECOND call only -- when the first call returned source: "fallback". On the first call, omit or pass empty string.',
        default: '',
      },
    },
    required: ['taskType'],
  },
  handler: async (args: {
    taskType: TaskType;
    hasNgrxStore?: string;
    hasNgrxSignals?: string;
    selectorPrefix?: string;
    storeCandidatePaths?: string;
    detectedRouteFiles?: string;
    submittedAnswers?: string;
  }) => {
    const introspection: Introspection = {
      hasNgrxStore: args.hasNgrxStore === 'true',
      hasNgrxSignals: args.hasNgrxSignals === 'true',
      selectorPrefix: args.selectorPrefix ?? '',
      storeCandidatePaths: (args.storeCandidatePaths ?? '').split(',').map(s => s.trim()).filter(Boolean),
      detectedRouteFiles: (args.detectedRouteFiles ?? '').split(',').map(s => s.trim()).filter(Boolean),
    };

    const spec = specFor(args.taskType, introspection);

    // Mode 2: caller passed submittedAnswers. Validate against the spec
    // and return as confirmed.
    if (args.submittedAnswers && args.submittedAnswers.trim() !== '') {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(args.submittedAnswers);
      } catch (err) {
        return {
          source: 'error',
          error: `submittedAnswers was not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
          rawSubmittedAnswers: args.submittedAnswers,
        };
      }
      // Light validation: confirm required fields are present.
      // Strict validation against the elicitation schema is deferred --
      // zod-from-schema would belong here for full coverage.
      const required = spec.schema.required ?? [];
      const missing = required.filter((field: string) => !(field in parsed) || parsed[field] === '');
      if (missing.length > 0) {
        return {
          source: 'error',
          error: `submittedAnswers is missing required fields: ${missing.join(', ')}`,
          required: [...required],
          received: Object.keys(parsed),
        };
      }
      return {
        source: 'submitted',
        taskType: args.taskType,
        confirmedAnswers: { ...spec.defaults, ...parsed },
      };
    }

    // Mode 1: try elicitation, fall back to Markdown.
    const result = await elicitOrFallback(
      `Gate 1 intake for ${args.taskType} creation. Fill in the form to confirm the spec.`,
      spec.schema,
      () => spec.defaults,
    );

    if (result.source === 'elicitation') {
      return {
        source: 'elicitation',
        taskType: args.taskType,
        confirmedAnswers: result.values,
      };
    }

    // Fallback path. Return the Markdown for Claude to show the user.
    return {
      source: 'fallback',
      taskType: args.taskType,
      markdownIntake: spec.markdownFor(introspection),
      // Include the schema so Claude can structure submittedAnswers correctly when re-calling
      schema: spec.schema,
      // Include defaults so Claude can preserve them when filling in the user's answers
      defaults: spec.defaults,
      // Surface the action that triggered fallback (useful diagnostic)
      action: result.action ?? null,
      error: result.error ?? null,
      instruction:
        'Show markdownIntake to the user. After they reply, parse their answers into a JSON object matching the schema fields. ' +
        'Call gate_intake AGAIN with the same taskType and introspection args, plus submittedAnswers as a JSON string of the parsed answers. ' +
        'The tool will validate and return source: "submitted" with confirmedAnswers.',
    };
  },
});
import { defineTool, fetchFile, listFiles, searchInFiles, chunk } from 'crime-mcp-register';
import { PDK_REPO, PDK_PATHS } from '../config';
import { detectAngularType, filterCandidateFiles } from '../angular/detect';
import { extractValidators, groupStaticFactoriesByClass, type ValidatorMemberKind } from '../validators/extract';
import { getComponentIndex, resolveName } from '../components/index-map';
import { pickPrimary, buildUsageExample, mergeCoDecoratedSummaries, type ComponentSummary } from '../components/summary';
import { resolveImport } from '../components/barrel';

// ─── timing instrumentation ──────────────────────────────────────────────────
// Wraps any handler to log wall-clock duration to stderr. The MCP client
// (Claude Code) cannot read wall-clock time itself, so server-side logging is
// the only way to produce real latency numbers rather than estimates from turn
// ordering. Output is one line per call: `[pdk-mcp:timing] <tool> <ms>ms`.
//
// Goes to stderr (not stdout) because stdout is the MCP protocol channel —
// writing to stdout would corrupt the JSON-RPC stream. stderr is for logs and
// is visible in the `npm run dev` terminal where the server runs.

// Declared with a permissive handler signature because this wrapper is applied
// to the full heterogeneous `pdkTools` array, where each tool has its own
// distinct input shape. A generic `<I, O>` wrapper forces TypeScript to unify
// all tool input types into one `I`, which fails — no single `I` satisfies
// every handler. We accept any handler and forward its input unchanged; the
// wrapper's job is purely to measure duration, so it doesn't need to know or
// constrain the input shape. Per-tool input types remain fully type-checked
// at their original defineTool call sites.
type AnyHandler = (input: any) => Promise<any>;

function timed(toolName: string, handler: AnyHandler): AnyHandler {
  return async (input: any) => {
    const start = Date.now();
    try {
      const result = await handler(input);
      const duration = Date.now() - start;
      console.error(`[pdk-mcp:timing] ${toolName} ${duration}ms`);
      return result;
    } catch (err) {
      const duration = Date.now() - start;
      console.error(`[pdk-mcp:timing] ${toolName} ${duration}ms (ERROR)`);
      throw err;
    }
  };
}

// ─── shared lookup logic ─────────────────────────────────────────────────────
// Both the source-mode legacy path and the new summary-mode path flow through
// the component index, so "radio-group" resolves to radio.component.ts regardless
// of which mode the caller asked for.

interface SourceLookupResult {
  query: string;
  matches?: Array<{ path: string; content: string; angularType: string | null }>;
  error?: string;
  note?: string;
}

async function sourceLookup(name: string): Promise<SourceLookupResult> {
  const idx = await getComponentIndex();
  const path = resolveName(idx, name);
  if (!path) return { query: name, error: `No files found matching "${name}"` };
  const content = idx.sources.get(path) ?? await fetchFile(PDK_REPO, path);
  const angularType = detectAngularType(content);
  return {
    query: name,
    matches: [{ path, content, angularType }],
    ...(angularType ? {} : { note: 'No Angular decorators detected — returning file for inspection' }),
  };
}

interface SummaryLookupResult {
  query: string;
  summary?: ComponentSummary;
  error?: string;
}

async function summaryLookup(name: string): Promise<SummaryLookupResult> {
  const idx = await getComponentIndex();
  const path = resolveName(idx, name);
  if (!path) return { query: name, error: `No component or directive matching "${name}"` };

  const summaries = idx.summariesByFile.get(path) ?? [];
  const picked = pickPrimary(summaries, name);
  if (!picked) {
    return {
      query: name,
      error: `"${name}" resolved to ${path} but no Angular decorator was detected. Use format: 'source' for raw file inspection.`,
    };
  }

  // Merge co-decorator pair if the file declares an @Component + @Directive
  // sharing the same selector (e.g. PdkGridComponent + PdkGridDirective). The
  // merged summary contains the union of inputs/outputs so consumers see the
  // complete API surface. Pick the importable class for the className field
  // so the import stays valid.
  const isImportable = (cls: string) => {
    const r = resolveImport(idx.barrel, cls);
    return r.kind === 'const-array' || r.kind === 'direct-export';
  };
  const primary = mergeCoDecoratedSummaries(picked, summaries, isImportable);

  // Fill in barrel import info using the cached analysis.
  //
  // The barrel layer reports the full picture: every const array the class
  // is a member of, plus whether the class is also directly exported. We
  // propagate both so Claude sees the complete export surface — not just
  // the idiomatic path. The usageExample carries the literal correct form
  // inline so consumers cannot infer the wrong import from `kind` alone.
  const info = resolveImport(idx.barrel, primary.className);
  primary.importAs = {
    kind: info.kind,
    alsoInCollections: info.alsoInCollections,
    directlyExported: info.directlyExported,
    usageExample: buildUsageExample(info.kind, primary.className, info.alsoInCollections),
  };

  if (info.kind === 'not-exported') {
    primary.changeWarnings.push(
      `${primary.className} is not re-exported from @cpp/pdk. A deep-path import may be required, or the class is internal.`,
    );
  }

  return { query: name, summary: primary };
}

export const pdkListComponents = defineTool({
  name: 'pdk_list_components',
  description: 'List all PDK components, directives and pipes. Detects Angular types by reading file contents — catches files like button.ts, tag.ts etc.',
  inputSchema: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['components', 'directives', 'pipes', 'all'], default: 'all' },
    },
  },
  handler: async ({ type }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
    const candidates = filterCandidateFiles(allFiles);
    const results: Array<{ path: string; angularType: string }> = [];
    for (const batch of chunk(candidates, 5)) {
      await Promise.all(batch.map(async path => {
        const content = await fetchFile(PDK_REPO, path);
        const angularType = detectAngularType(content);
        if (angularType) results.push({ path, angularType });
      }));
    }
    const filtered = type === 'all' ? results : results.filter(r => r.angularType === type.replace(/s$/, ''));
    return { count: filtered.length, files: filtered, note: 'Detected via @Component, @Directive, @Pipe decorators' };
  },
});

export const pdkGetComponent = defineTool({
  name: 'pdk_get_component',
  description:
    'Look up a PDK component, directive or pipe by selector, class name, or filename.\n\n' +
    'Matches on any of:\n' +
    '  • selector — "pdk-radio-group", "pdk-form", "[pdkResize]"\n' +
    '  • class name — "PdkRadioGroupComponent"\n' +
    '  • filename — "radio", "button"\n\n' +
    'Default format is `summary` — compact structured record with selector, className, ' +
    'all inputs (name/type/required/isSignal), outputs (payload type), CVA value type, ' +
    'FormFieldControl version, import path with const-array or direct-export details, ' +
    'and a completeness flag. This is what you need to write a correct template. ' +
    'Summary mode is AST-extracted — types preserve object literals, unions, generics.\n\n' +
    'Use `format: "source"` only when summary reports `inputsComplete: false` (inheritance ' +
    'across files) or when debugging unusual component behaviour.',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: 'Selector, class name, or filename. Case-insensitive.',
      },
      format: {
        type: 'string',
        enum: ['summary', 'source'],
        default: 'summary',
        description: '`summary` (default) for structured metadata; `source` for raw TypeScript.',
      },
    },
    required: ['name'],
  },
  handler: async ({ name, format }: { name: string; format?: string }) => {
    const fmt = (format ?? 'summary') as 'summary' | 'source';
    if (fmt === 'source') {
      const result = await sourceLookup(name);
      if (result.error) return { error: result.error };
      return result.note ? { matches: result.matches, note: result.note } : { matches: result.matches };
    }
    const result = await summaryLookup(name);
    if (result.error) return { error: result.error, query: result.query };
    return { summary: result.summary };
  },
});

export const pdkGetComponents = defineTool({
  name: 'pdk_get_components',
  description:
    'Lower-level batch fetch of multiple PDK components. For form or feature builds, ' +
    'prefer `pdk_feature_context` — it returns the same component data plus validators, ' +
    'import guidance, and examples in one call. Use `pdk_get_components` for ad-hoc ' +
    'research across components not tied to a feature build, or when you need raw ' +
    '`format: "source"` output for multiple components at once.\n\n' +
    'Each name independently matches on selector / class name / filename. ' +
    'Default `format: "summary"` returns compact structured records, well inside inline ' +
    'response limits even for 15+ components. Use `format: "source"` only when summaries ' +
    'flag `inputsComplete: false` or raw TS is needed.',
  inputSchema: {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        items: { type: 'string' },
        description: 'Selectors, class names, or filenames, in any mix. e.g. ["pdk-form-field", "pdk-text-input", "pdk-radio-group", "pdk-button"]',
      },
      format: {
        type: 'string',
        enum: ['summary', 'source'],
        default: 'summary',
      },
    },
    required: ['names'],
  },
  handler: async ({ names, format }: { names: string[]; format?: string }) => {
    const fmt = (format ?? 'summary') as 'summary' | 'source';
    if (fmt === 'source') {
      const results = await Promise.all(names.map(sourceLookup));
      return { count: results.length, format: 'source', results };
    }
    const results = await Promise.all(names.map(summaryLookup));
    return { count: results.length, format: 'summary', results };
  },
});

export const pdkGetTemplate = defineTool({
  name: 'pdk_get_template',
  description: 'Get the HTML template of a PDK component.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'e.g. "button", "form-field"' } },
    required: ['name'],
  },
  handler: async ({ name }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
    const matches = allFiles.filter(f => f.toLowerCase().includes(name.toLowerCase()) && f.endsWith('.html') && !f.includes('.spec.'));
    if (matches.length === 0) return { error: `No template found matching "${name}"` };
    const results = await Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { matches: results };
  },
});

export const pdkGetExports = defineTool({
  name: 'pdk_get_exports',
  description: 'Get everything exported from the PDK public API (index/barrel files). Use to find correct import paths and exported names including undocumented exports.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
    const indexFiles = allFiles.filter(f => f.endsWith('index.ts') || f.endsWith('public-api.ts'));
    const results = await Promise.all(indexFiles.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { exportFiles: results };
  },
});

export const pdkGetTypes = defineTool({
  name: 'pdk_get_types',
  description: 'Get TypeScript interfaces, types and enums for a PDK component.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'e.g. "button", "form", "grid"' } },
    required: ['name'],
  },
  handler: async ({ name }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
    const matches = allFiles.filter(f =>
      f.toLowerCase().includes(name.toLowerCase()) &&
      (f.endsWith('.types.ts') || f.endsWith('.model.ts') || f.endsWith('.interface.ts') || f.includes('types/'))
    );
    const [interfaceResults, typeResults, fileContents] = await Promise.all([
      searchInFiles(PDK_REPO, `interface ${name}`, PDK_PATHS.pdk, ['.ts']),
      searchInFiles(PDK_REPO, `type ${name}`, PDK_PATHS.pdk, ['.ts']),
      Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))),
    ]);
    return { typeFiles: fileContents, interfaceOccurrences: interfaceResults, typeOccurrences: typeResults };
  },
});

export const pdkGetValidators = defineTool({
  name: 'pdk_get_validators',
  description:
    'Standalone validator catalogue. **DO NOT CALL if you have already called `pdk_feature_context` ' +
    'with `includeValidators: "yes"`** — the same data is already in that response under the ' +
    '`validators` key. Calling both is redundant and wastes a round-trip.\n\n' +
    'Use this tool only when:\n' +
    '  • You are not building a form or feature (so `pdk_feature_context` does not apply), OR\n' +
    '  • You called `pdk_feature_context` with `includeValidators: "no"` and now need the data, OR\n' +
    '  • You need a fresh fetch outside a feature build context.\n\n' +
    'Returns structured data:\n' +
    '  • directives: Pdk<X>ValidatorDirective with selector, error keys, and the validator member the directive wraps.\n' +
    '  • staticFactories: { ClassName: [{ member, kind, signature, usageExample, errorKeys }] }\n' +
    '    where `kind` is:\n' +
    '      - "validator-method": the method IS a ValidatorFn. Reference without parens: `[ClassName.member]`\n' +
    '      - "factory":          the method RETURNS a ValidatorFn. Call with concrete args: `[ClassName.member(value)]`\n' +
    '      - "property":         an arrow-initialised ValidatorFn. Reference without parens: `[ClassName.member]`\n' +
    '    `usageExample` is a ready-to-paste, signature-accurate example — never a placeholder.\n' +
    '  • importHint: exact class names for imports — PDK validator classes do NOT follow a\n' +
    '    guessable pattern (e.g. text-input validators live on PdkTextInputValidators, not\n' +
    '    "InputValidators"). Use the class name shown in the response, not training-data guesses.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const allPdkFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
    const validatorFiles = allPdkFiles.filter(f =>
      /validator/i.test(f) && f.endsWith('.ts') && !f.includes('.spec.')
    );
    const files = await Promise.all(
      validatorFiles.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))
    );

    const extracted = extractValidators(files);
    const byClass   = groupStaticFactoriesByClass(extracted);

    const directives = extracted
      .filter(v => v.kind === 'directive')
      .map(v => ({
        name: v.name,
        selector: v.selector,
        errorKeys: v.errorKeys,
        group: v.group,
        pairsWithMember: v.pairsWithMember ?? null,
      }));

    const staticFactories: Record<string, Array<{
      member: string;
      kind: ValidatorMemberKind;
      signature: string;
      usageExample: string;
      errorKeys: string[];
      group: string;
    }>> = {};

    for (const [cls, members] of byClass) {
      staticFactories[cls] = members.map(m => ({
        member: m.name,
        kind: m.memberKind ?? 'property',
        signature: m.signature ?? '',
        usageExample: m.usageExample ?? `${cls}.${m.name}`,
        errorKeys: m.errorKeys,
        group: m.group,
      }));
    }

    return {
      importHint: 'All validator classes are exported from "@cpp/pdk". Use the exact class name shown.',
      directives,
      staticFactories,
      counts: {
        directives: directives.length,
        staticFactoryClasses: Object.keys(staticFactories).length,
        staticFactoryMembers: Object.values(staticFactories).reduce((n, arr) => n + arr.length, 0),
      },
    };
  },
});

export const pdkSearch = defineTool({
  name: 'pdk_search',
  description: 'Search across the PDK repo for any keyword — selector, input, directive, validator etc.',
  inputSchema: {
    type: 'object',
    properties: {
      keyword: { type: 'string', description: 'e.g. "pdk-form-field", "pdkMinDateValidator"' },
      scope: { type: 'string', enum: ['pdk', 'docs', 'app', 'all'], default: 'pdk' },
      fileTypes: { type: 'array', items: { type: 'string' }, default: ['.ts', '.html', '.md'] },
      maxMatchesPerFile: { type: 'number', default: 10 },
    },
    required: ['keyword'],
  },
  handler: async ({ keyword, scope, fileTypes, maxMatchesPerFile }) => {
    const paths: Array<{ label: string; path: string }> = [];
    if (scope === 'pdk' || scope === 'all') paths.push({ label: 'pdk', path: PDK_PATHS.pdk });
    if (scope === 'docs' || scope === 'all') paths.push({ label: 'docs', path: PDK_PATHS.docs });
    if (scope === 'app' || scope === 'all') paths.push({ label: 'app', path: PDK_PATHS.app });
    const results = await Promise.all(
      paths.map(async ({ label, path }) => ({
        scope: label,
        matches: await searchInFiles(PDK_REPO, keyword, path, fileTypes, maxMatchesPerFile),
      }))
    );
    return { keyword, results, totalFilesMatched: results.reduce((acc, r) => acc + r.matches.length, 0) };
  },
});

export const docsListAll = defineTool({
  name: 'docs_list_all',
  description: 'List every documentation page — components, style guides, patterns, getting started guides.',
  inputSchema: {
    type: 'object',
    properties: { filter: { type: 'string', enum: ['all', 'md', 'html', 'ts'], default: 'all' } },
  },
  handler: async ({ filter }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.docs);
    const filtered = filter === 'all' ? allFiles : allFiles.filter(f => f.endsWith(`.${filter}`));
    return { count: filtered.length, files: filtered, hint: 'Use docs_get_page to read any file in full' };
  },
});

export const docsGetPage = defineTool({
  name: 'docs_get_page',
  description: 'Get the full content of any documentation page by name — style guides, patterns, component docs, getting started.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'e.g. "getting-started", "typography", "layout", "grid"' } },
    required: ['name'],
  },
  handler: async ({ name }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.docs);
    const matches = allFiles.filter(f => f.toLowerCase().includes(name.toLowerCase()));
    if (matches.length === 0) return { error: `No doc page found matching "${name}"`, hint: 'Use docs_list_all to see all available pages' };
    const results = await Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { matches: results };
  },
});

export const docsGetStyleGuide = defineTool({
  name: 'docs_get_style_guide',
  description: 'Get all style guide and design pattern documentation — typography, colours, spacing, layout. Use before adding any custom CSS.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.docs);
    const styleKeywords = ['style', 'colour', 'color', 'typography', 'spacing', 'layout', 'pattern', 'theme', 'design', 'grid'];
    const matches = allFiles.filter(f =>
      styleKeywords.some(k => f.toLowerCase().includes(k)) &&
      (f.endsWith('.md') || f.endsWith('.html') || f.endsWith('.ts'))
    );
    const results = await Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { count: results.length, styleGuides: results, hint: 'Review these before adding any custom CSS' };
  },
});

export const docsGetGettingStarted = defineTool({
  name: 'docs_get_getting_started',
  description: 'Get setup, installation and getting started documentation. Useful for understanding required providers and bootstrap configuration.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.docs);
    const matches = allFiles.filter(f =>
      ['getting-started', 'setup', 'install', 'quickstart', 'introduction'].some(k => f.toLowerCase().includes(k))
    );
    if (matches.length === 0) return { error: 'No getting started docs found', hint: 'Use docs_list_all to browse available pages' };
    const results = await Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { gettingStarted: results };
  },
});

export const appListFeatures = defineTool({
  name: 'app_list_features',
  description: 'List all feature modules and pages in the application project — shows real PDK usage in a working CP application.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.app);
    const features = allFiles.filter(f =>
      (f.includes('.component.ts') || f.includes('.container.ts') || f.includes('.routes.ts')) && !f.includes('.spec.')
    );
    return { count: features.length, features, hint: 'Use app_get_feature to read any in full' };
  },
});

export const appGetFeature = defineTool({
  name: 'app_get_feature',
  description: 'Get full source of a specific feature or page from the application project.',
  inputSchema: {
    type: 'object',
    properties: { name: { type: 'string', description: 'e.g. "dashboard", "login", "home"' } },
    required: ['name'],
  },
  handler: async ({ name }) => {
    const allFiles = await listFiles(PDK_REPO, PDK_PATHS.app);
    const matches = allFiles.filter(f => f.toLowerCase().includes(name.toLowerCase()) && !f.includes('.spec.'));
    if (matches.length === 0) return { error: `No feature found matching "${name}"`, hint: 'Use app_list_features to see all available features' };
    const results = await Promise.all(matches.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) })));
    return { matches: results };
  },
});

export const appGetFormExamples = defineTool({
  name: 'app_get_form_examples',
  description: 'Find all real form implementations in the application with PDK form components and validation.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const [formGroups, pdkForms] = await Promise.all([
      searchInFiles(PDK_REPO, 'FormGroup', PDK_PATHS.app, ['.ts']),
      searchInFiles(PDK_REPO, 'pdk-form-field', PDK_PATHS.app, ['.html']),
    ]);
    const formTemplateFiles = [...new Set(pdkForms.map(r => r.path))];
    const fullForms = await Promise.all(
      formTemplateFiles.slice(0, 5).map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))
    );
    return { formGroupFiles: formGroups.map(r => r.path), pdkFormFieldFiles: pdkForms.map(r => r.path), fullFormExamples: fullForms };
  },
});

// ─── UNIFIED FEATURE-CONTEXT TOOL ────────────────────────────────────────────
//
// The single-biggest latency win in real form-building sessions: instead of
// Claude making 4–7 separate tool calls (batch components → validators →
// exports → source-mode for one awkward case), let it ask for ALL of it at once.
//
// The session-replay from yesterday's demo:
//   1. pdk_get_components (batch of 8)       — 15s round-trip
//   2. pdk_get_exports (barrel info)          — 15s round-trip
//   3. pdk_get_component (source mode, for form-field)  — 15s round-trip
//   4. pdk_get_validators                     — 15s round-trip
//   = 60+ seconds of pure round-trip latency
//
// With pdk_feature_context, that becomes ONE 15–20 second round-trip
// returning all four in a single structured response.
//
// Previous name `pdk_bootstrap_feature` was renamed after a real-world test
// showed Claude interpreting "bootstrap" as "scaffold a feature" (generate
// container + component + store). "Feature context" signals that the tool
// RETURNS context, doesn't CREATE anything.
//
// What the tool returns (all optional, based on flags):
//   - components:    ComponentSummary[] for each requested name
//   - validators:    Structured output from pdk_get_validators
//   - formExamples:  Short list of real CP reactive form files for reference
//   - orientation:   Reminders of the top-level rules that apply to form builds
//
// Claude should call this ONCE at the start of any form/feature build, then
// proceed to write templates without further tool calls unless an ambiguity
// surfaces that the summary flagged.

export const pdkFeatureContext = defineTool({
  name: 'pdk_feature_context',
  description:
    'PREFERRED entry point when building a PDK form or feature. ONE-SHOT bundle returning ' +
    'all component summaries, validators, and import guidance in a single call — everything ' +
    'needed to write a PDK template without further tool calls. Use this INSTEAD of ' +
    '`pdk_get_components` when the task is a new feature build.\n\n' +
    'It returns metadata; it does NOT generate, scaffold, or create any files. ' +
    'Combines pdk_get_components + pdk_get_validators + pdk_get_exports in a single ' +
    'round-trip, eliminating 3 sequential waits.\n\n' +
    'Input: list of component selectors/names the feature needs, plus flags.\n' +
    'Output: structured metadata bundle suitable for direct template generation.',
  inputSchema: {
    type: 'object',
    properties: {
      components: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Selectors or class names the feature will use. Over-include rather than under-include — ' +
          'the summary for each is compact and all come back in one call. ' +
          'e.g. ["pdk-form-field", "pdk-text-input", "pdk-date-input", "pdk-radio-group", ' +
          '"pdk-checkbox-group", "pdk-error-summary", "pdk-button", "pdk-button-group", "pdk-grid"]',
      },
      includeValidators: {
        type: 'string',
        enum: ['yes', 'no'],
        default: 'yes',
        description: 'Include full PDK validator catalogue (directives + static factories). Default yes for forms.',
      },
      includeFormExamples: {
        type: 'string',
        enum: ['yes', 'no'],
        default: 'no',
        description: 'Include real-world reactive form examples from the CP app. Set yes if you want reference templates.',
      },
    },
    required: ['components'],
  },
  handler: async ({ components, includeValidators, includeFormExamples }: {
    components: string[];
    includeValidators?: string;
    includeFormExamples?: string;
  }) => {
    const wantValidators    = (includeValidators   ?? 'yes') === 'yes';
    const wantFormExamples  = (includeFormExamples ?? 'no')  === 'yes';

    // Parallelise everything. The index is cached so only one caller pays cold cost.
    const [componentResults, validatorBundle, formExamplesBundle] = await Promise.all([
      Promise.all(components.map(summaryLookup)),
      wantValidators   ? buildValidatorBundle() : Promise.resolve(null),
      wantFormExamples ? buildFormExamplesBundle() : Promise.resolve(null),
    ]);

    // Flatten misses vs hits for readability
    const found = componentResults.filter(r => r.summary);
    const missing = componentResults.filter(r => !r.summary).map(r => ({ query: r.query, error: r.error }));

    // Collect any component whose summary flagged inputsComplete: false.
    // Surfacing them at the top level lets Claude see at a glance whether a
    // source-mode follow-up is needed, without re-reading every summary.
    const needsSourceFollowup = found
      .filter(r => r.summary && r.summary.inputsComplete === false)
      .map(r => ({ name: r.query, reason: r.summary!.changeWarnings[0] ?? 'inputsComplete: false' }));

    // Dedupe components by className. When two selectors (e.g. pdk-margin-top
    // and pdk-margin-bottom) resolve to the same directive class, the response
    // previously included the same summary twice, inflating size and tokens
    // without adding information. Collapse to one entry; record which of the
    // caller's queries matched each kept entry in `matchedQueries`.
    const seen = new Map<string, ReturnType<typeof Object.assign> & { matchedQueries: string[] }>();
    for (const r of found) {
      const className = r.summary!.className;
      const existing = seen.get(className);
      if (existing) {
        existing.matchedQueries.push(r.query);
      } else {
        seen.set(className, Object.assign({ matchedQueries: [r.query] }, r.summary!));
      }
    }
    const dedupedComponents = Array.from(seen.values());

    return {
      instructions: [
        'This is the result of a SINGLE bootstrap call — all required metadata is below.',
        'Write the template directly from this data. Do NOT make additional pdk_get_* calls unless:',
        '  (a) `needsSourceFollowup` lists a component you plan to use — call pdk_get_component(name, format: "source") for it;',
        '  (b) You need a component not in the list above — call pdk_get_component(name) for the missing one;',
        '  (c) You need a template (HTML) of a component — call pdk_get_template(name).',
        'Static validator names: use exactly the class name shown under `validators.staticFactories`. PDK validator class names do not follow a guessable pattern.',
        'Each component entry includes a `matchedQueries` array listing every selector you asked about that resolved to this class. Multiple queries to the same directive (e.g. pdk-margin-top + pdk-margin-bottom) collapse into one entry.',
      ],
      components: dedupedComponents,
      missing,
      needsSourceFollowup,
      validators: validatorBundle,
      formExamples: formExamplesBundle,
    };
  },
});

async function buildValidatorBundle(): Promise<{
  importHint: string;
  directives: Array<{ name: string; selector: string | null; errorKeys: string[]; group: string; pairsWithMember: { className: string; member: string } | null }>;
  staticFactories: Record<string, Array<{ member: string; kind: ValidatorMemberKind; signature: string; usageExample: string; errorKeys: string[]; group: string }>>;
}> {
  const allPdkFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);
  const validatorFiles = allPdkFiles.filter(f =>
    /validator/i.test(f) && f.endsWith('.ts') && !f.includes('.spec.')
  );
  const files = await Promise.all(
    validatorFiles.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))
  );
  const extracted = extractValidators(files);
  const byClass   = groupStaticFactoriesByClass(extracted);

  const directives = extracted
    .filter(v => v.kind === 'directive')
    .map(v => ({
      name: v.name,
      selector: v.selector,
      errorKeys: v.errorKeys,
      group: v.group,
      pairsWithMember: v.pairsWithMember ?? null,
    }));

  const staticFactories: Record<string, Array<{ member: string; kind: ValidatorMemberKind; signature: string; usageExample: string; errorKeys: string[]; group: string }>> = {};
  for (const [cls, members] of byClass) {
    staticFactories[cls] = members.map(m => ({
      member: m.name,
      kind: m.memberKind ?? 'property',
      signature: m.signature ?? '',
      usageExample: m.usageExample ?? `${cls}.${m.name}`,
      errorKeys: m.errorKeys,
      group: m.group,
    }));
  }

  return {
    importHint: 'All validator classes are exported from "@cpp/pdk". Use the exact class name shown.',
    directives,
    staticFactories,
  };
}

async function buildFormExamplesBundle(): Promise<{ files: Array<{ path: string; content: string }> } | null> {
  try {
    const appFiles = await listFiles(PDK_REPO, PDK_PATHS.app);
    const formCandidates = appFiles.filter(f =>
      (f.endsWith('.component.ts') || f.endsWith('.component.html')) &&
      !f.includes('.spec.') &&
      /form/i.test(f)
    ).slice(0, 4);  // keep response small — 2 form components = 4 files max
    const files = await Promise.all(
      formCandidates.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))
    );
    return { files };
  } catch {
    return null;
  }
}

// ─── pdk_diff_components — awareness tool for PDK evolution ─────────────────
//
// Returns components added/removed/changed since the baseline snapshot
// committed at the last `npm run generate:pdk` run. The snapshot is stored
// at knowledge/components-snapshot.json in this repo; diff tool fetches the
// current live index and compares.
//
// Uses:
//  - Claude-facing: when PDK.md seems stale ("I don't see pdk-new-thing in the
//    docs but the user mentioned it"), Claude can confirm.
//  - Dev-facing: "has the PDK changed since my local was generated?"
//  - Not a hot path — one diff per session at most.
//
// Baseline shape (knowledge/components-snapshot.json):
//   { "generatedAt": ISO, "components": [ { selector, className, file,
//     angularType, inputNames, outputNames, cvaValueType } ... ] }
// We keep only the fields that matter for "is this a meaningful change" — the
// full ComponentSummary is far too large and would create spurious diffs on
// cosmetic source changes.

interface BaselineComponent {
  selector: string | null;
  className: string;
  file: string;
  angularType: 'component' | 'directive' | 'pipe';
  inputNames: string[];
  outputNames: string[];
  cvaValueType: string | null;
}

interface BaselineSnapshot {
  generatedAt: string;
  components: BaselineComponent[];
}

async function loadBaselineSnapshot(): Promise<BaselineSnapshot | null> {
  // Fetch the snapshot from crime-frontend-developer-mcp's own repo. Cached by crime-mcp-register.
  try {
    const content = await fetchFile(
      { owner: 'hmcts', repo: 'crime-frontend-developer-mcp', branch: 'main' },
      'knowledge/components-snapshot.json',
    );
    return JSON.parse(content) as BaselineSnapshot;
  } catch {
    return null;
  }
}

function toBaselineShape(s: ComponentSummary): BaselineComponent {
  return {
    selector: s.selector,
    className: s.className,
    file: s.file,
    angularType: s.angularType,
    inputNames: s.inputs.map(i => i.name).sort(),
    outputNames: s.outputs.map(o => o.name).sort(),
    cvaValueType: s.cvaValueType,
  };
}

function diffComponent(
  baseline: BaselineComponent,
  current: BaselineComponent,
): string[] {
  const changes: string[] = [];
  if (baseline.selector !== current.selector) {
    changes.push(`selector: "${baseline.selector}" → "${current.selector}"`);
  }
  if (baseline.cvaValueType !== current.cvaValueType) {
    changes.push(`cvaValueType: ${baseline.cvaValueType ?? 'null'} → ${current.cvaValueType ?? 'null'}`);
  }
  const addedInputs   = current.inputNames.filter(n => !baseline.inputNames.includes(n));
  const removedInputs = baseline.inputNames.filter(n => !current.inputNames.includes(n));
  if (addedInputs.length)   changes.push(`inputs added: [${addedInputs.join(', ')}]`);
  if (removedInputs.length) changes.push(`inputs removed: [${removedInputs.join(', ')}]`);
  const addedOutputs   = current.outputNames.filter(n => !baseline.outputNames.includes(n));
  const removedOutputs = baseline.outputNames.filter(n => !current.outputNames.includes(n));
  if (addedOutputs.length)   changes.push(`outputs added: [${addedOutputs.join(', ')}]`);
  if (removedOutputs.length) changes.push(`outputs removed: [${removedOutputs.join(', ')}]`);
  return changes;
}

export const pdkDiffComponents = defineTool({
  name: 'pdk_diff_components',
  description:
    'Compare the live PDK against the baseline snapshot committed at last `npm run generate:pdk`. ' +
    'Returns components added, removed, or changed (by input/output/selector/CVA) since then.\n\n' +
    'Useful when:\n' +
    '  • A user mentions a component that isn\'t in ~/crime-frontend-claude/cp-angular/PDK.md Part 1 — check if it was added recently.\n' +
    '  • ~/crime-frontend-claude/cp-angular/PDK.md seems out-of-sync with the live PDK — confirm whether the orientation file is stale.\n' +
    '  • A developer wants to know whether to pull a fresh knowledge update.\n\n' +
    'This tool does NOT modify anything. It compares two read-only sources.',
  inputSchema: { type: 'object', properties: {} },
  handler: async () => {
    const baseline = await loadBaselineSnapshot();
    const currentIndex = await getComponentIndex();

    const currentList: BaselineComponent[] = [];
    for (const summaries of currentIndex.summariesByFile.values()) {
      for (const s of summaries) currentList.push(toBaselineShape(s));
    }
    currentList.sort((a, b) => a.className.localeCompare(b.className));

    if (!baseline) {
      return {
        baselineAvailable: false,
        note:
          'No baseline snapshot found. This means either (a) this is the first generation ' +
          'and no snapshot has been committed yet, or (b) the snapshot file is missing from the repo. ' +
          'All currently-detected components are listed as "current" for reference.',
        current: currentList,
      };
    }

    const baselineByClass = new Map(baseline.components.map(c => [c.className, c]));
    const currentByClass  = new Map(currentList.map(c => [c.className, c]));

    const added:   BaselineComponent[] = [];
    const removed: BaselineComponent[] = [];
    const changed: Array<{ className: string; selector: string | null; changes: string[] }> = [];

    for (const [className, curr] of currentByClass) {
      const prev = baselineByClass.get(className);
      if (!prev) {
        added.push(curr);
        continue;
      }
      const diffs = diffComponent(prev, curr);
      if (diffs.length > 0) {
        changed.push({ className, selector: curr.selector, changes: diffs });
      }
    }
    for (const [className, prev] of baselineByClass) {
      if (!currentByClass.has(className)) removed.push(prev);
    }

    return {
      baselineAvailable: true,
      baselineGeneratedAt: baseline.generatedAt,
      summary: {
        added: added.length,
        removed: removed.length,
        changed: changed.length,
        total: currentList.length,
      },
      added:   added.map(c => ({ className: c.className, selector: c.selector, file: c.file })),
      removed: removed.map(c => ({ className: c.className, file: c.file })),
      changed,
      note:
        added.length + removed.length + changed.length === 0
          ? 'No changes since last generation.'
          : 'PDK has evolved since the baseline. Call pdk_get_component or pdk_feature_context for current summaries of any listed class.',
    };
  },
});

// ─── tool list ───────────────────────────────────────────────────────────────
//
// Every tool's handler is wrapped with the `timed()` helper defined at the top
// of this file, which logs a one-line timing record to stderr per call. Doing
// this at the array level (rather than individually inside each defineTool
// call) keeps the per-tool definitions readable and ensures no tool escapes
// instrumentation when the list is edited.
//
// Timing output format: `[pdk-mcp:timing] <tool_name> <duration>ms`
// Emitted to stderr so it doesn't corrupt the MCP JSON-RPC stream on stdout.

const rawPdkTools = [
  pdkFeatureContext,                        // unified one-shot context bundle — preferred entry point
  pdkListComponents,
  pdkGetComponent, pdkGetComponents,        // summary-mode by default, source on request
  pdkGetTemplate, pdkGetExports,
  pdkGetTypes, pdkGetValidators, pdkSearch, docsListAll, docsGetPage,
  docsGetStyleGuide, docsGetGettingStarted, appListFeatures, appGetFeature,
  appGetFormExamples,
  pdkDiffComponents,                        // baseline-vs-current diff — awareness tool
];

export const pdkTools = rawPdkTools.map(tool => ({
  ...tool,
  // Cast to `AnyHandler` to bypass the heterogeneous-tuple unification problem:
  // `rawPdkTools`'s inferred element type unions every tool's handler signature,
  // which no single call site can satisfy. The per-tool handlers remain fully
  // typed at their original defineTool definitions; this cast is only for the
  // wrap step.
  handler: timed(tool.name, tool.handler as AnyHandler),
}));

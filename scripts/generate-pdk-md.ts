/**
 * PDK knowledge generator — Phase 2 rewrite.
 *
 * ─── What this script does ────────────────────────────────────────────────
 * Reads the live PDK repo (hmcts/cpp-ui-pdk2) and regenerates:
 *   - knowledge/PDK.md              (orientation + import reference)
 *   - knowledge/PDK-COMPONENTS.md   (per-component details)
 *   - knowledge/PDK-FORMS.md        (form patterns + validator catalogue)
 *   - knowledge/PDK-LAYOUT.md       (static content; no dynamic data today)
 *   - knowledge/version.json        (combined hash for SessionStart hook)
 *   - knowledge/components-snapshot.json   (baseline for pdk_diff_components)
 *
 * ─── What changed in Phase 2 ──────────────────────────────────────────────
 *   1. Single extractor. No more parallel regex code — every component,
 *      input, output, validator, and const-array comes from the AST
 *      extractors in src/components/ and src/validators/. The same functions
 *      the runtime tools use. "Two systems of truth" is gone.
 *
 *   2. No static catalogue. Descriptions now derive from: JSDoc on the
 *      class → docs repo → summary-based auto-description. Every component
 *      gets first-class treatment regardless of when it was added.
 *
 *   3. Tool catalogue auto-rendered. Part 4 of PDK.md used to be a hand-
 *      maintained list of tools. Now it's generated from the pdkTools array
 *      directly — add a tool in code and it appears in the docs.
 *
 *   4. Snapshot written. knowledge/components-snapshot.json is produced as
 *      a side-effect of generation. pdk_diff_components reads this to
 *      report what's changed since the last run.
 *
 *   5. CI-safety. Deterministic output (sorted keys, no timestamp in hash
 *      input, locale-stable sorting), exit codes, and `--check` mode for
 *      DevOps to gate commits. See GENERATOR.md for DevOps integration notes.
 *
 * ─── CLI ──────────────────────────────────────────────────────────────────
 *   node dist/scripts/generate-pdk-md.js              Regenerate all.
 *   node dist/scripts/generate-pdk-md.js --check      Exit 0 if no change
 *                                                     needed, exit 1 if the
 *                                                     regenerate would alter
 *                                                     committed files. Does
 *                                                     not write.
 *
 * Exit codes:
 *   0   Success. In --check: no changes needed. In normal: files written.
 *   1   --check only: regeneration would alter files. CI should act.
 *   2   Generation failed (network, parse error, etc.).
 */

import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { fetchFile, listFiles } from 'crime-mcp-register';
import { PDK_REPO, PDK_PATHS, KNOWLEDGE_PATHS } from '../src/config';
import { filterCandidateFiles } from '../src/angular/detect';
import {
  summariseFile,
  buildUsageExample,
  mergeCoDecoratedSummaries,
  type ComponentSummary,
  type CrossFileTypeResolver,
} from '../src/components/summary';
import { analyseBarrel, resolveImport, type BarrelAnalysis, type BarrelSource } from '../src/components/barrel';
import { extractValidators, groupStaticFactoriesByClass, type ExtractedValidator } from '../src/validators/extract';
import { pdkTools } from '../src/tools/pdk-tools';

function log(msg: string): void { console.error(`[generate-pdk-md] ${msg}`); }

// ─── INGESTION ──────────────────────────────────────────────────────────────

interface ComponentRecord {
  summary: ComponentSummary;
  jsdoc: string | null;
  docsContent: string | null;
}

interface Ingestion {
  components: ComponentRecord[];      // every Angular-decorated class in the PDK
  validators: ExtractedValidator[];   // every validator directive / static class member
  barrel: BarrelAnalysis;             // full barrel analysis for import paths
}

async function ingest(): Promise<Ingestion> {
  log('Listing PDK files…');
  const allPdkFiles = await listFiles(PDK_REPO, PDK_PATHS.pdk);

  const componentCandidates = filterCandidateFiles(allPdkFiles);
  log(`Fetching ${componentCandidates.length} candidate component files…`);
  const componentFetches = await Promise.all(
    componentCandidates.map(async p => ({ path: p, content: await fetchFile(PDK_REPO, p) })),
  );

  // Build sources map for cross-file type resolution. Same approach used at
  // runtime by src/components/index-map.ts — keeps the two layers aligned.
  const sources = new Map<string, string>();
  for (const { path: p, content } of componentFetches) sources.set(p, content);

  const typeSourceCache = new Map<string, string | null>();
  const crossFileTypeResolver: CrossFileTypeResolver = (typeName: string) => {
    if (typeSourceCache.has(typeName)) return typeSourceCache.get(typeName)!;
    const re = new RegExp(`export\\s+type\\s+${typeName}\\b`);
    for (const [, content] of sources) {
      if (re.test(content)) { typeSourceCache.set(typeName, content); return content; }
    }
    typeSourceCache.set(typeName, null);
    return null;
  };

  // Summarise every candidate file. Individual file failure is non-fatal —
  // the AST extractor never throws on well-formed TypeScript, but badly-
  // formed files shouldn't block the whole generation.
  const allSummaries: ComponentSummary[] = [];
  for (const { path: p, content } of componentFetches) {
    try {
      const summaries = summariseFile(p, content, crossFileTypeResolver);
      allSummaries.push(...summaries);
    } catch (err) {
      log(`  WARN: summariseFile failed for ${p}: ${(err as Error).message}`);
    }
  }

  log('Fetching docs tree…');
  const docsFiles = await fetchAllDocs();
  const docsBySelector = new Map<string, string>();
  log(`  ${docsFiles.length} doc files to search`);

  const validatorFilePaths = allPdkFiles.filter(f =>
    /validator/i.test(f) && f.endsWith('.ts') && !f.includes('.spec.'),
  );
  log(`Fetching ${validatorFilePaths.length} validator files…`);
  const validatorFileContents = await Promise.all(
    validatorFilePaths.map(async p => ({ path: p, content: await fetchFile(PDK_REPO, p) })),
  );
  const validators = extractValidators(validatorFileContents);

  const barrelPaths = new Set<string>(
    allPdkFiles.filter(f => /\/(index|public[_-]api)\.ts$/.test(f)),
  );
  for (const [p, content] of sources) {
    if (barrelPaths.has(p)) continue;
    if (/export\s+const\s+Pdk\w+\s*=\s*\[/.test(content)) barrelPaths.add(p);
  }
  const barrelFetches = await Promise.all(
    Array.from(barrelPaths).map(async p => {
      const existing = sources.get(p);
      if (existing) return { path: p, content: existing };
      const content = await fetchFile(PDK_REPO, p);
      sources.set(p, content);
      return { path: p, content };
    }),
  );
  const barrelSources: BarrelSource[] = barrelFetches;
  const resolver = (fromBarrel: string, relative: string): string | null => {
    const fromDir = fromBarrel.replace(/\/[^/]+$/, '');
    const target = normaliseRelativePath(fromDir, relative);
    for (const candidate of [`${target}.ts`, `${target}/index.ts`, `${target}/public-api.ts`, `${target}/public_api.ts`]) {
      if (sources.has(candidate)) return sources.get(candidate)!;
    }
    return null;
  };
  const barrel = analyseBarrel(barrelSources, resolver);

  // Group summaries by file. Co-decorator pairs (selector shared between
  // an @Component and an @Directive in the same file — e.g. PdkGridComponent
  // + PdkGridDirective) merge into ONE summary so that the catalogue and
  // import hints reflect the union of inputs/outputs the host element
  // actually receives at runtime.
  const summariesByFile = new Map<string, ComponentSummary[]>();
  for (const s of allSummaries) {
    const list = summariesByFile.get(s.file) ?? [];
    list.push(s);
    summariesByFile.set(s.file, list);
  }
  const isImportable = (cls: string) => {
    const r = resolveImport(barrel, cls);
    return r.kind === 'const-array' || r.kind === 'direct-export';
  };
  const mergedSummaries: ComponentSummary[] = [];
  const coveredClassNames = new Set<string>();
  for (const s of allSummaries) {
    if (coveredClassNames.has(s.className)) continue;
    const fileSummaries = summariesByFile.get(s.file) ?? [];
    const merged = mergeCoDecoratedSummaries(s, fileSummaries, isImportable);
    mergedSummaries.push(merged);
    if (merged.coDecoratedClasses) {
      for (const cls of merged.coDecoratedClasses) coveredClassNames.add(cls);
    } else {
      coveredClassNames.add(s.className);
    }
  }

  const componentRecords: ComponentRecord[] = [];
  for (const summary of mergedSummaries) {
    const srcText = sources.get(summary.file) ?? '';
    const jsdoc = extractJsdocForClass(srcText, summary.className);
    const docsContent = await findDocsForSelector(summary.selector, docsFiles, docsBySelector);

    const exportInfo = resolveImport(barrel, summary.className);
    summary.importAs = {
      kind: exportInfo.kind,
      alsoInCollections: exportInfo.alsoInCollections,
      directlyExported: exportInfo.directlyExported,
      usageExample: buildUsageExample(exportInfo.kind, summary.className, exportInfo.alsoInCollections),
    };

    componentRecords.push({ summary, jsdoc, docsContent });
  }

  componentRecords.sort((a, b) => a.summary.className.localeCompare(b.summary.className));

  return { components: componentRecords, validators, barrel };
}

function normaliseRelativePath(fromDir: string, relative: string): string {
  if (relative.startsWith('./')) return `${fromDir}/${relative.slice(2)}`;
  if (relative.startsWith('../')) {
    const parts = fromDir.split('/');
    let rel = relative;
    while (rel.startsWith('../')) { parts.pop(); rel = rel.slice(3); }
    return `${parts.join('/')}/${rel}`;
  }
  return relative;
}

async function fetchAllDocs(): Promise<string[]> {
  try {
    const files = await listFiles(PDK_REPO, PDK_PATHS.docs);
    return files.filter(f => f.endsWith('.ts') && !f.includes('.spec.'));
  } catch {
    return [];
  }
}

function selectorToDocName(selector: string | null): string {
  if (!selector) return '';
  const m = selector.match(/pdk-([a-z-]+)/i);
  return m ? m[1].toLowerCase() : '';
}

async function findDocsForSelector(
  selector: string | null,
  docsFiles: string[],
  cache: Map<string, string>,
): Promise<string | null> {
  if (!selector) return null;
  if (cache.has(selector)) return cache.get(selector)! || null;
  const name = selectorToDocName(selector);
  if (!name) { cache.set(selector, ''); return null; }

  const segments = name.split('-');
  for (let len = segments.length; len >= 1; len--) {
    const fragment = segments.slice(0, len).join('-');
    const match = docsFiles.find(f =>
      f.toLowerCase().includes(`/${fragment}/`) ||
      f.toLowerCase().endsWith(`/${fragment}.ts`) ||
      f.toLowerCase().endsWith(`/${fragment}`),
    );
    if (match) {
      try {
        const content = await fetchFile(PDK_REPO, match);
        cache.set(selector, content);
        return content;
      } catch { /* ignore — docs fetch is non-fatal */ }
    }
  }
  cache.set(selector, '');
  return null;
}

function extractJsdocForClass(src: string, className: string): string | null {
  const re = new RegExp(`/\\*\\*([\\s\\S]*?)\\*/\\s*(?:@\\w+\\([\\s\\S]*?\\)\\s*)*(?:export\\s+)?class\\s+${className}\\b`);
  const m = src.match(re);
  if (!m) return null;
  const body = m[1]
    .split('\n')
    .map(line => line.replace(/^\s*\*\s?/, ''))
    .join('\n')
    .trim();
  return body.length ? body : null;
}

// ─── DESCRIPTION DERIVATION ────────────────────────────────────────────────

function deriveDescription(rec: ComponentRecord): string {
  if (rec.jsdoc && rec.jsdoc.length > 20 && !isTrivialJsdoc(rec.jsdoc)) {
    return rec.jsdoc;
  }
  if (rec.docsContent && rec.docsContent.length > 50) {
    const prose = extractProseFromDocsSource(rec.docsContent);
    if (prose) return prose;
  }
  return autoDescribe(rec.summary);
}

function isTrivialJsdoc(text: string): boolean {
  const cleaned = text.trim();
  if (cleaned.length < 30) return true;
  if (/^(TODO|FIXME|@see|@deprecated)/i.test(cleaned)) return true;
  return false;
}

function extractProseFromDocsSource(src: string): string | null {
  const topComment = src.match(/^\s*\/\*\*?([\s\S]{20,400}?)\*\//);
  if (topComment) {
    const body = topComment[1]
      .split('\n')
      .map(l => l.replace(/^\s*\*\s?/, ''))
      .join('\n')
      .trim();
    if (body.length > 30) return body;
  }
  const templateMatch = src.match(/template:\s*`([\s\S]{30,500}?)`/);
  if (templateMatch) {
    const html = templateMatch[1];
    const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (plain.length > 30) return plain.slice(0, 240);
  }
  return null;
}

function autoDescribe(s: ComponentSummary): string {
  const bits: string[] = [];
  const kindWord = s.angularType === 'pipe' ? 'pipe' : s.angularType === 'directive' ? 'directive' : 'component';
  if (s.selector) {
    bits.push(`\`${s.selector}\` — PDK ${kindWord}.`);
  } else {
    bits.push(`${s.className} — PDK ${kindWord} (no selector).`);
  }
  if (s.inputs.length > 0) {
    const names = s.inputs.slice(0, 4).map(i => `\`${i.name}\``).join(', ');
    bits.push(`Inputs: ${names}${s.inputs.length > 4 ? `, and ${s.inputs.length - 4} more` : ''}.`);
  }
  if (s.outputs.length > 0) {
    const names = s.outputs.map(o => `\`${o.name}\``).join(', ');
    bits.push(`Outputs: ${names}.`);
  }
  if (s.formFieldControl) {
    bits.push(`Provides FormFieldControl${s.formFieldControl} — can sit directly inside \`pdk-form-field\`.`);
  } else if (s.cvaValueType) {
    bits.push(`Implements ControlValueAccessor with value type \`${s.cvaValueType}\`.`);
  }
  return bits.join(' ');
}

// ─── MARKDOWN RENDERERS ────────────────────────────────────────────────────

function renderPdkMd(ing: Ingestion, toolCatalogue: string): string {
  const out: string[] = [];
  out.push('# CPP PDK — Orientation');
  out.push('');
  out.push(
    'This file orients Claude to the Platform Design Kit. It is one of four PDK files ' +
    '(`PDK.md`, `PDK-COMPONENTS.md`, `PDK-FORMS.md`, `PDK-LAYOUT.md`) that apply whenever ' +
    '`@cpp/pdk` is installed.',
  );
  out.push('');
  out.push(
    '**The MCP server `crime-frontend-developer-mcp` is the only source of truth for structural PDK data.** ' +
    'Use the tools listed in Part 4 to look up selectors, inputs, outputs, import paths, and ' +
    'validators. This file is a map of WHAT exists; the tools give you the exact HOW.',
  );
  out.push('');

  out.push('## Part 1 — Component catalogue');
  out.push('');
  out.push(`${ing.components.length} components, directives, and pipes detected in the live PDK. The table below is the complete index — selector, class name, and whether the component provides a FormFieldControl (marked ✦).`);
  out.push('');
  out.push('**For input/output/type details on any entry, call `pdk_get_component(selector)` or batch via `pdk_feature_context`.** Per-component details are intentionally NOT in a static markdown file — they come from the MCP tool to stay live and avoid truncation.');
  out.push('');
  out.push('A **✦** in the Form-field column means the component provides `FormFieldControl` / `FormFieldControlV2` itself and can sit directly inside `<pdk-form-field>` without an additional directive.');
  out.push('');

  const byCategory = groupComponentsByCategory(ing.components);
  for (const [category, records] of byCategory) {
    out.push(`### ${category}`);
    out.push('');
    out.push('| Selector | Class | Form-field? |');
    out.push('|---|---|---|');
    for (const rec of records) {
      const sel = rec.summary.selector ?? '—';
      const ffcMarker = rec.summary.formFieldControl ? `✦ ${rec.summary.formFieldControl}` : '';
      out.push(`| \`${sel}\` | \`${rec.summary.className}\` | ${ffcMarker} |`);
    }
    out.push('');
  }

  out.push('## Part 2 — Import reference (live from source)');
  out.push('');
  out.push('**Every PDK class is exported from `@cpp/pdk`**. The idiomatic import depends on whether the class belongs to a const-array collection:');
  out.push('');
  out.push('- **Const-array members** — `import { PdkForm } from \'@cpp/pdk\'` then `imports: [PdkForm]` in a standalone component\'s imports array.');
  out.push('- **Direct exports only** — `import { PdkSomeClass } from \'@cpp/pdk\'` then `imports: [PdkSomeClass]`');
  out.push('');
  out.push('**No spread operator is needed.** Angular flattens nested arrays in the `imports: []` of a standalone component automatically (since v14), so `imports: [PdkForm]` is correct and idiomatic. The spread form `imports: [...PdkForm]` also works but is unnecessary boilerplate. The spread is only relevant inside an NgModule.imports — which modern PDK apps rarely use.');
  out.push('');
  out.push('Most PDK classes are both: the const array is the convention, but direct import also works. Call `pdk_get_component` or `pdk_feature_context` to get the exact `importAs` for any class.');
  out.push('');
  out.push('Available const arrays, alphabetised:');
  out.push('');
  const sortedArrays = Array.from(ing.barrel.constArrays.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [name, members] of sortedArrays) {
    out.push(`- \`${name}\` — ${members.length} members (${members.slice(0, 3).join(', ')}${members.length > 3 ? ', …' : ''})`);
  }
  out.push('');

  out.push('## Part 3 — Rules that always apply');
  out.push('');
  out.push('1. **No GOV.UK classes.** The PDK wraps GOV.UK design-system patterns — use PDK components/directives, never raw `govuk-*` CSS classes.');
  out.push('2. **Never invent selectors or class names.** Selectors like `form[pdk-form]` and class names like `PdkErrorSummaryComponent` cannot be inferred from the component name. Query the MCP before writing any template.');
  out.push('3. **`booleanAttribute: true` inputs support bare-attribute form.** `<element unvisited>` is equivalent to `[unvisited]="true"`. For boolean inputs WITHOUT this flag, always use `[foo]="true"` — bare form would assign an empty string.');
  out.push('4. **`acceptedValues` constrain what you write.** When a summary shows `acceptedValues: ["small", "medium", "large"]`, only those values are valid for that input.');
  out.push('');

  out.push('## Part 4 — MCP tools');
  out.push('');
  out.push('The `crime-frontend-developer-mcp` server exposes these tools. Descriptions are generated directly from the tool definitions — they reflect the live server capability.');
  out.push('');
  out.push(toolCatalogue);
  out.push('');

  return out.join('\n');
}

function groupComponentsByCategory(components: ComponentRecord[]): Map<string, ComponentRecord[]> {
  const byCategory = new Map<string, ComponentRecord[]>();
  for (const rec of components) {
    const cat = categorise(rec.summary);
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(rec);
  }
  const ordered = new Map<string, ComponentRecord[]>();
  const keys = Array.from(byCategory.keys()).sort();
  const other = keys.indexOf('Other');
  if (other >= 0) { keys.splice(other, 1); keys.push('Other'); }
  for (const k of keys) ordered.set(k, byCategory.get(k)!);
  return ordered;
}

function categorise(s: ComponentSummary): string {
  if (s.angularType === 'pipe') return 'Pipes';
  const file = s.file.toLowerCase();
  if (/\/(form|input|text-input|password-input|currency-input|time-input|date-input|date-picker|select|multi-select|autosuggest|radio|checkbox|textarea|file-input|rich-text-input|character-count|error-|hint|form-field)/.test(file)) return 'Form controls and field wrappers';
  if (/\/(button|action|back-link|arrow-link|service-navigation|pager|pagination|breadcrumbs)/.test(file)) return 'Buttons and navigation';
  if (/\/(grid|panel|divider|collapsable|details|accordion|tabs|table|summary-|page-header|masthead|header|footer|related|inset-text|foldable-text|warning-text|notification-banner|phase-banner|cookie-|context-panel|alert|icon)/.test(file)) return 'Layout and structure';
  if (/\/(badge|tag|activity-indicator|searchbar|dropdown|skip-link|error-message)/.test(file)) return 'Content widgets';
  if (/\/core\//.test(file)) return 'Core utilities';
  return 'Other';
}

function renderPdkComponentsMd(ing: Ingestion): string {
  const out: string[] = [];
  out.push('# PDK Components — Deep reference');
  out.push('');
  out.push('Structural detail for every PDK component, directive, and pipe.');
  out.push(`This file enumerates **${ing.components.length}** entries, grouped by category, and is regenerated by \`npm run generate:pdk\` from the live repo source. When in doubt about any field — inputs, outputs, accepted values, import path — call \`pdk_get_component\` for current data.`);
  out.push('');

  const byCategory = groupComponentsByCategory(ing.components);
  for (const [category, records] of byCategory) {
    out.push(`## ${category}`);
    out.push('');
    for (const rec of records) {
      out.push(renderComponentBlock(rec));
      out.push('');
    }
  }
  return out.join('\n');
}

function renderComponentBlock(rec: ComponentRecord): string {
  const s = rec.summary;
  const out: string[] = [];
  out.push(`### ${s.className}`);
  out.push('');
  if (s.selector) out.push(`**Selector:** \`${s.selector}\``);
  out.push(`**Angular type:** ${s.angularType}`);
  const importHint = renderImportHint(s);
  if (importHint) out.push(`**Import:** ${importHint}`);
  out.push('');

  const description = deriveDescription(rec);
  if (description) { out.push(description); out.push(''); }

  if (s.inputs.length > 0) {
    out.push('**Inputs:**');
    out.push('');
    out.push('| Name | Type | Required | Notes |');
    out.push('|---|---|---|---|');
    for (const i of s.inputs) {
      const notes: string[] = [];
      if (i.attribute && i.attribute !== i.name) notes.push(`attribute alias: \`${i.attribute}\``);
      if (i.booleanAttribute) notes.push('bare-attribute form OK');
      if (i.acceptedValues) notes.push(`accepts: ${i.acceptedValues.map(v => `\`${v}\``).join(', ')}`);
      if (i.shortcutFor) notes.push(`shortcut for \`${i.shortcutFor} = "${i.shortcutValue}"\``);
      if (i.isSignal) notes.push('signal input');
      out.push(`| \`${i.name}\` | \`${escapePipes(i.type)}\` | ${i.required ? 'yes' : 'no'} | ${notes.join('; ') || '—'} |`);
    }
    out.push('');
  }

  if (s.outputs.length > 0) {
    out.push('**Outputs:**');
    out.push('');
    for (const o of s.outputs) {
      out.push(`- \`(${o.name})\` → \`${o.payloadType}\``);
    }
    out.push('');
  }

  if (s.cvaValueType) {
    out.push(`**ControlValueAccessor:** \`${s.cvaValueType}\` — use as form control value type.`);
    out.push('');
  }
  if (s.formFieldControl) {
    out.push(`**FormFieldControl${s.formFieldControl}:** component provides itself — place directly inside \`<pdk-form-field>\` without additional directives.`);
    out.push('');
  }
  if (!s.inputsComplete && s.changeWarnings.length > 0) {
    out.push('**Caveats:**');
    for (const w of s.changeWarnings) out.push(`- ${w}`);
    out.push('');
  }

  return out.join('\n');
}

function escapePipes(s: string): string {
  // Types in table cells need pipe characters escaped, else markdown breaks.
  return s.replace(/\|/g, '\\|');
}

function renderImportHint(s: ComponentSummary): string {
  const { kind, alsoInCollections, directlyExported } = s.importAs;
  if (kind === 'const-array' && alsoInCollections.length > 0) {
    const primary = alsoInCollections[0];
    const extra = alsoInCollections.length > 1 ? ` (also in: ${alsoInCollections.slice(1).join(', ')})` : '';
    const direct = directlyExported ? '; direct import of the class also works' : '';
    return `\`import { ${primary} } from '@cpp/pdk'\` then \`imports: [${primary}]\`${extra}${direct}`;
  }
  if (kind === 'direct-export') {
    return `\`import { ${s.className} } from '@cpp/pdk'\``;
  }
  if (kind === 'not-exported') {
    return 'not exported — internal use only';
  }
  return '';
}

function renderPdkFormsMd(ing: Ingestion): string {
  const out: string[] = [];
  out.push('# PDK Forms — Patterns and validator catalogue');
  out.push('');
  out.push('When building any reactive or template-driven form in a CP application, use this file as orientation and query the MCP for exact details.');
  out.push('');

  // Mandatory rule — placed before any other content so Claude encounters
  // it on every form build, in both reactive and template-driven contexts.
  // This rule is non-AST-derivable: it's a semantic distinction about what
  // `[errors]` is for, not a structural fact the extractor can detect from
  // the input's type signature.
  out.push('## Mandatory rule — `pdk-form-field` `[errors]` input');
  out.push('');
  out.push('**Never wire `[errors]` on `pdk-form-field` to a FormControl\'s errors or to an ngModel\'s errors, in reactive forms OR template-driven forms.**');
  out.push('');
  out.push('`pdk-form-field` consumes `NgControl`\'s validation errors internally via the `FormFieldControl` it wraps. Wiring `[errors]="form.controls.x.errors"` (reactive) or `[errors]="x.errors"` (template-driven) double-reads the same source and causes timing bugs on `valueChanges`.');
  out.push('');
  out.push('`[errors]` is **only** for external sources:');
  out.push('  - Server-returned validation results (e.g. HTTP 422 responses)');
  out.push('  - Cross-field validation that Angular does not compute');
  out.push('  - Parent-component state errors pushed down into the field');
  out.push('');
  out.push('If you don\'t have an external error source, **do not bind `[errors]`**. Leave it off entirely — the form field will render internal validation errors correctly without it.');
  out.push('');

  out.push('## Form structure');
  out.push('');
  out.push('- `pdk-form` is an **attribute directive on `<form>`** — selector is `form[pdk-form]`, NOT `<pdk-form>`.');
  out.push('- `pdk-error-summary` MUST sit ABOVE the form, never inside.');
  out.push('- Every field wraps in `pdk-form-field` with a non-empty `label`.');
  out.push('- Submit button: `type="submit"` inside `<pdk-button-group>` inside the form.');
  out.push('- Wire `(validSubmit)` and `(errors)` on the form — without `(errors)`, invalid submissions are silent.');
  out.push('');

  out.push('## `[errorMessages]` on `pdk-form-field` — array shape, not key-value object');
  out.push('');
  out.push('`pdk-form-field` exposes `[errorMessages]` typed as `ErrorMessageConfig[]` — an ARRAY of objects with literal `rule` and `message` fields. Inside the component, the array is searched with `.find(c => c.rule === activeErrorKey)`, so a plain key-value object will silently produce no message and the form will fail validation without surfacing why.');
  out.push('');
  out.push('Correct shape:');
  out.push('');
  out.push('```html');
  out.push('<pdk-form-field label="Full name"');
  out.push('                [errorMessages]="[');
  out.push('                  { rule: \'required\', message: \'Enter the full name\' }');
  out.push('                ]">');
  out.push('  <input pdk-input pdk-text-input formControlName="fullName" />');
  out.push('</pdk-form-field>');
  out.push('```');
  out.push('');
  out.push('Wrong shape (will not render any message — silent failure):');
  out.push('');
  out.push('```html');
  out.push('<!-- WRONG — typed as ErrorMessageConfig[] but bound as object -->');
  out.push('<pdk-form-field label="Full name"');
  out.push('                [errorMessages]="{ required: \'Enter the full name\' }">');
  out.push('  ...');
  out.push('</pdk-form-field>');
  out.push('```');
  out.push('');
  out.push('Each entry has two fields:');
  out.push('  - `rule` — the validator key. Standard Angular keys (`required`, `email`, `pattern`, `minlength`, `maxlength`) plus PDK-validator-specific keys (`postcode`, `addressLine`, etc. — see the validator catalogue below for which key each validator emits).');
  out.push('  - `message` — `string | ((error: any) => string)`. Use a plain string unless you need to format from the error payload.');
  out.push('');
  out.push('The MCP `pdk_get_component` summary now ships the type shape inline alongside the type name (`typeShape: "{ rule: string; message: string | ((error: any) => string) }"`), so verify before binding.');
  out.push('');

  out.push('## Validator catalogue');
  out.push('');
  out.push('Two mechanisms: attribute directives on inputs, and static members referenced in validator arrays.');
  out.push('');

  out.push('### Directives (template-applied)');
  out.push('');
  out.push('| Selector | Directive class | Wraps | Error keys |');
  out.push('|---|---|---|---|');
  const directives = ing.validators
    .filter(v => v.kind === 'directive')
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const d of directives) {
    const wrap = d.pairsWithMember ? `\`${d.pairsWithMember.className}.${d.pairsWithMember.member}\`` : '—';
    out.push(`| \`${d.selector ?? '—'}\` | \`${d.name}\` | ${wrap} | ${d.errorKeys.join(', ') || '—'} |`);
  }
  out.push('');

  out.push('### Static members (FormControl validators array)');
  out.push('');
  const byClass = groupStaticFactoriesByClass(ing.validators);
  for (const [className, members] of Array.from(byClass.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    out.push(`#### ${className}`);
    out.push('');
    out.push('| Member | Kind | Signature | Use as | Error keys |');
    out.push('|---|---|---|---|---|');
    for (const m of members.sort((a, b) => a.name.localeCompare(b.name))) {
      const sig = m.signature || '—';
      const use = `\`${m.usageExample ?? `${className}.${m.name}`}\``;
      out.push(`| \`${m.name}\` | ${m.memberKind ?? 'property'} | \`${escapePipes(sig)}\` | ${use} | ${m.errorKeys.join(', ') || '—'} |`);
    }
    out.push('');
  }

  out.push('**Key distinction:** `validator-method` means the method IS a ValidatorFn — reference without parens. `factory` means it RETURNS a ValidatorFn — call with the concrete value. See the "Use as" column for the ready-to-paste form.');
  out.push('');

  out.push('## FormFieldControl providers');
  out.push('');
  out.push('These components can sit directly inside `<pdk-form-field>` because they provide `FormFieldControl` themselves:');
  out.push('');
  const ffc = ing.components.filter(r => r.summary.formFieldControl).sort((a, b) => a.summary.className.localeCompare(b.summary.className));
  for (const r of ffc) {
    out.push(`- \`${r.summary.selector ?? r.summary.className}\` — ${r.summary.formFieldControl}`);
  }
  out.push('');

  return out.join('\n');
}

function renderPdkLayoutMd(): string {
  return `# PDK Layout — Patterns and structural rules

## Container / presentation split

**See \`cp-angular/ARCHITECTURE.md\` for the authoritative rules.** Containers own data and logic; presentation components own UI. A container's template MUST be a shell — component selectors plus \`<h1>\` and \`<pdk-error-summary>\` only. Native HTML in a container is a violation (\`ContainerTemplateMustBeShell\`).

## Page structure

Typical CP feature page:

\`\`\`html
<pdk-error-summary [errors]="formErrors"></pdk-error-summary>

<form pdk-form (validSubmit)="onSubmit()" (errors)="formErrors = $event">
  <pdk-grid>
    <!-- fields in pdk-form-field wrappers -->
  </pdk-grid>

  <pdk-button-group>
    <button type="submit" pdk-button>Save and continue</button>
  </pdk-button-group>
</form>
\`\`\`

## Grid

\`pdk-grid\` is the standard column container. Most single-column forms don't need it; multi-column layouts do. Query \`pdk_get_component('pdk-grid')\` for the current input surface.

## Error summary

- Always above the form, never inside.
- Wired to the form's \`(errors)\` output.
- Array of \`{ fieldId, message }\` — the error summary renders anchor links that scroll to each field.

## Buttons

Submit button: \`type="submit"\`, inside \`<pdk-button-group>\`. Bare \`pdk-button\` attribute applies the default variant. For other variants, check \`pdk_get_component('pdk-button')\` for the current \`acceptedValues\` on the \`pdk-button\` input.
`;
}

// ─── TOOL CATALOGUE — auto-rendered from pdkTools ─────────────────────────

function renderToolCatalogue(): string {
  const out: string[] = [];
  for (const tool of pdkTools) {
    const name = tool.name as string;
    const desc = (tool.description as string).split('\n')[0];
    out.push(`- **\`${name}\`** — ${desc}`);
  }
  return out.join('\n');
}

// ─── SNAPSHOT (for pdk_diff_components baseline) ────────────────────────────

function buildSnapshot(ing: Ingestion): string {
  const components = ing.components.map(r => ({
    selector:     r.summary.selector,
    className:    r.summary.className,
    file:         r.summary.file,
    angularType:  r.summary.angularType,
    inputNames:   r.summary.inputs.map(i => i.name).sort(),
    outputNames:  r.summary.outputs.map(o => o.name).sort(),
    cvaValueType: r.summary.cvaValueType,
  }));
  components.sort((a, b) => a.className.localeCompare(b.className));
  // No generatedAt — we want byte-identical snapshots when the PDK hasn't
  // actually changed, so CI can skip redundant commits.
  return JSON.stringify({ components }, null, 2) + '\n';
}

// ─── VERSION + HASH ─────────────────────────────────────────────────────────

function hashContent(content: string): string {
  return crypto.createHash('md5').update(content).digest('hex');
}

function buildCombinedHash(hashable: Record<string, string>): string {
  const sortedKeys = Object.keys(hashable).sort((a, b) => a.localeCompare(b, 'en'));
  const combined = sortedKeys.map(k => `${k}\n${hashable[k]}`).join('\n---\n');
  return hashContent(combined);
}

function readDirFiles(dirName: string): Record<string, string> {
  const fullPath = path.resolve(__dirname, '..', 'knowledge', dirName);
  if (!fs.existsSync(fullPath)) return {};
  const result: Record<string, string> = {};
  const files = fs.readdirSync(fullPath).filter(f => f.endsWith('.md')).sort();
  for (const f of files) {
    result[`knowledge/${dirName}/${f}`] = fs.readFileSync(path.join(fullPath, f), 'utf-8');
  }
  return result;
}

// ─── MAIN ───────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const checkMode = args.includes('--check');

  log(checkMode ? 'Running in --check mode (no writes)' : 'Running in generate mode');

  let ing: Ingestion;
  try {
    ing = await ingest();
  } catch (err) {
    console.error(`[generate-pdk-md] FATAL: ingestion failed: ${(err as Error).message}`);
    process.exit(2);
    return;
  }

  const toolCatalogue = renderToolCatalogue();

  const generatedFiles: Record<string, string> = {
    [KNOWLEDGE_PATHS.pdkMd]:           renderPdkMd(ing, toolCatalogue),
    [KNOWLEDGE_PATHS.pdkComponentsMd]: renderPdkComponentsMd(ing),
    [KNOWLEDGE_PATHS.pdkFormsMd]:      renderPdkFormsMd(ing),
    [KNOWLEDGE_PATHS.pdkLayoutMd]:     renderPdkLayoutMd(),
  };

  const claudeMdPath = path.resolve(__dirname, '..', KNOWLEDGE_PATHS.claudeMd);
  const claudeMdContent = fs.existsSync(claudeMdPath) ? fs.readFileSync(claudeMdPath, 'utf-8') : '';

  const agentFiles = readDirFiles('agents');
  const commandFiles = readDirFiles('commands');

  const hashable: Record<string, string> = {
    ...generatedFiles,
    [KNOWLEDGE_PATHS.claudeMd]: claudeMdContent,
    ...agentFiles,
    ...commandFiles,
  };
  const combinedHash = buildCombinedHash(hashable);

  const versionContent = JSON.stringify({
    hash: combinedHash,
    generated: new Date().toISOString(),
    repo: `${PDK_REPO.owner}/${PDK_REPO.repo}`,
    branch: PDK_REPO.branch,
    files: Object.keys(hashable).sort((a, b) => a.localeCompare(b, 'en')),
  }, null, 2) + '\n';

  const snapshotContent = buildSnapshot(ing);

  const writePlan: Array<{ relPath: string; content: string }> = [
    ...Object.entries(generatedFiles).map(([relPath, content]) => ({ relPath, content })),
    { relPath: `${KNOWLEDGE_PATHS.root}/version.json`,             content: versionContent },
    { relPath: `${KNOWLEDGE_PATHS.root}/components-snapshot.json`, content: snapshotContent },
  ];

  if (checkMode) {
    const changed: string[] = [];
    for (const { relPath, content } of writePlan) {
      const outputPath = path.resolve(__dirname, '..', relPath);
      const existing = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf-8') : null;

      // version.json includes a wall-clock timestamp — compare only the hash.
      if (relPath.endsWith('version.json')) {
        const existingHash = safeReadHash(existing);
        const newHash = safeReadHash(content);
        if (existingHash !== newHash) changed.push(relPath);
        continue;
      }

      if (existing !== content) changed.push(relPath);
    }
    if (changed.length === 0) {
      console.error('[generate-pdk-md] --check: no changes would be written.');
      process.exit(0);
    }
    console.error(`[generate-pdk-md] --check: ${changed.length} file(s) would change:`);
    for (const f of changed) console.error(`  ${f}`);
    process.exit(1);
  }

  for (const { relPath, content } of writePlan) {
    const outputPath = path.resolve(__dirname, '..', relPath);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, content, 'utf-8');
    log(`Wrote ${relPath}`);
  }

  console.error('');
  console.error('✅ Knowledge files generated');
  console.error(`   Components    : ${ing.components.length}`);
  console.error(`   Const arrays  : ${ing.barrel.constArrays.size}`);
  console.error(`   Validators    : ${ing.validators.length}`);
  console.error(`   Agents        : ${Object.keys(agentFiles).length} (in hash)`);
  console.error(`   Commands      : ${Object.keys(commandFiles).length} (in hash)`);
  console.error(`   Combined hash : ${combinedHash}`);
  console.error('');
}

function safeReadHash(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as { hash?: string };
    return obj.hash ?? null;
  } catch { return null; }
}

main();

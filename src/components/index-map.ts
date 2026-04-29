/**
 * Component lookup index.
 *
 * Solves the yesterday-bug where `pdk_get_component("radio-group")` returned
 * nothing because the file is named `radio.component.ts`. The index builds
 * three keys per file — selector, class name, filename — so any of them resolves.
 *
 * Each file may contribute multiple class summaries (for multi-class files
 * like `radio.component.ts`). The index stores ALL summaries per file and
 * returns the primary match based on the user's query (see pickPrimary in
 * summary.ts).
 *
 * Barrel analysis is cached alongside the index because both derive from the
 * same file-tree snapshot. Both invalidate together at TTL.
 */

import { fetchFile, listFiles } from 'crime-mcp-register';
import { PDK_REPO, PDK_PATHS } from '../config';
import { filterCandidateFiles } from '../angular/detect';
import {
  summariseFile,
  type ComponentSummary,
} from './summary';
import {
  analyseBarrel,
  type BarrelAnalysis,
} from './barrel';

export interface ComponentIndex {
  /** file path → full source (cache-hot) */
  sources: Map<string, string>;
  /** file path → every summary derived from that file */
  summariesByFile: Map<string, ComponentSummary[]>;
  /** lowercase selector → file path */
  bySelector: Map<string, string>;
  /** exact class name → file path */
  byClassName: Map<string, string>;
  /** normalised lowercase filename stem → file path */
  byFilename: Map<string, string>;
  /** barrel analysis result */
  barrel: BarrelAnalysis;
  builtAt: number;
}

const INDEX_TTL_MS = 30 * 60 * 1000;

let cached: ComponentIndex | null = null;
let buildInFlight: Promise<ComponentIndex> | null = null;

export async function getComponentIndex(): Promise<ComponentIndex> {
  if (cached && Date.now() - cached.builtAt < INDEX_TTL_MS) return cached;
  if (buildInFlight) return buildInFlight;

  buildInFlight = buildIndex().then(idx => {
    cached = idx;
    buildInFlight = null;
    return idx;
  }).catch(err => {
    buildInFlight = null;
    throw err;
  });
  return buildInFlight;
}

export function invalidateComponentIndex(): void {
  cached = null;
  buildInFlight = null;
}

async function buildIndex(): Promise<ComponentIndex> {
  const allFiles   = await listFiles(PDK_REPO, PDK_PATHS.pdk);
  const candidates = filterCandidateFiles(allFiles);

  const fetched = await Promise.all(
    candidates.map(async path => ({ path, content: await fetchFile(PDK_REPO, path) }))
  );

  const sources         = new Map<string, string>();
  const summariesByFile = new Map<string, ComponentSummary[]>();
  const bySelector      = new Map<string, string>();
  const byClassName     = new Map<string, string>();
  const byFilename      = new Map<string, string>();

  // Populate `sources` first — the cross-file type resolver (below) reads from it
  // to expand string-union aliases declared in sibling files. Doing this in a
  // separate pass means summariseFile can consult the full corpus, not just
  // whichever files happen to have been processed first.
  for (const { path, content } of fetched) {
    sources.set(path, content);

    const base = path.split('/').pop() ?? path;
    const filenameKey = base
      .toLowerCase()
      .replace(/\.(component|directive|pipe)\.ts$/, '')
      .replace(/\.ts$/, '');
    if (!byFilename.has(filenameKey)) byFilename.set(filenameKey, path);
  }

  // Cross-file type resolver — given a type name (e.g. "LabelType", "ButtonType"),
  // return the source text of the file that exports it.
  //
  // Scans `sources` for `export type <name> = ...`. Linear scan across all files
  // is fine: only called when summariseFile hits an unknown type, which is rare
  // compared to the total input-processing work. Caches the first hit per name to
  // avoid repeated scanning.
  const typeSourceCache = new Map<string, string | null>();
  const crossFileTypeResolver = (typeName: string): string | null => {
    if (typeSourceCache.has(typeName)) return typeSourceCache.get(typeName)!;
    // Match either `export type <n>` or `export interface <n>` — both
    // are valid declaration forms for named types referenced by inputs.
    // (Phase 6 fix: previously only matched `export type`, which missed
    // interface declarations like `ErrorMessageConfig` and resulted in
    // typeShape never being populated for interface-typed inputs.)
    const re = new RegExp(`export\\s+(?:type|interface)\\s+${typeName}\\b`);
    for (const [, content] of sources) {
      if (re.test(content)) {
        typeSourceCache.set(typeName, content);
        return content;
      }
    }
    typeSourceCache.set(typeName, null);
    return null;
  };

  for (const { path, content } of fetched) {
    let summaries: ComponentSummary[];
    try {
      summaries = summariseFile(path, content, crossFileTypeResolver);
    } catch {
      // Extraction of an unusual file should never crash the index build.
      summaries = [];
    }
    if (summaries.length === 0) continue;
    summariesByFile.set(path, summaries);

    for (const s of summaries) {
      if (s.className && !byClassName.has(s.className)) {
        byClassName.set(s.className, path);
      }
      if (s.selector) {
        for (const variant of selectorVariants(s.selector)) {
          if (!bySelector.has(variant)) bySelector.set(variant, path);
        }
      }
    }
  }

  // Barrel — find every file that might contain public exports (index.ts,
  // public-api.ts, or public_api.ts — naming varies by project) OR const-array
  // declarations (any file containing `export const Pdk...= [`).
  // The real PDK uses `public_api.ts` (underscore) as its top-level barrel, not
  // the hyphenated form. The regex matches both spellings for future-proofing.
  const barrelPaths = new Set<string>(
    allFiles.filter(f => /\/(index|public[_-]api)\.ts$/.test(f))
  );
  // Scan ALL already-fetched source files for const-array declarations and promote
  // them into the barrel analysis. We already have the source in `sources`, so this
  // is free — no extra fetches.
  for (const [filePath, content] of sources) {
    if (barrelPaths.has(filePath)) continue;
    // Cheap pre-filter: only consider files with `export const Pdk` + array bracket.
    // Avoids the cost of AST-parsing every component file.
    if (/export\s+const\s+Pdk\w+\s*=\s*\[/.test(content)) {
      barrelPaths.add(filePath);
    }
  }

  // Fetch barrel files that aren't already in sources (the non-sources barrels are
  // usually already loaded if they were component candidates; pure-barrel files
  // like top-level index.ts need explicit fetch).
  const barrelFiles = await Promise.all(
    Array.from(barrelPaths).map(async path => {
      const existing = sources.get(path);
      if (existing) return { path, content: existing };
      const content = await fetchFile(PDK_REPO, path);
      sources.set(path, content);
      return { path, content };
    })
  );

  const resolver = (fromBarrel: string, relative: string): string | null => {
    // Resolve `relative` against `fromBarrel`'s directory and look it up in sources.
    // PDK re-exports tend to be `./subdir` (meaning a subdir index) or `./subdir/file`.
    const fromDir = fromBarrel.replace(/\/[^/]+$/, '');
    const target  = normaliseRelativePath(fromDir, relative);

    // Try exact `.ts`, then `/index.ts`, then `/public-api.ts` (or `/public_api.ts`)
    for (const candidate of [`${target}.ts`, `${target}/index.ts`, `${target}/public-api.ts`, `${target}/public_api.ts`]) {
      if (sources.has(candidate)) return sources.get(candidate)!;
    }
    return null;
  };

  const barrel = analyseBarrel(barrelFiles, resolver);

  return {
    sources,
    summariesByFile,
    bySelector,
    byClassName,
    byFilename,
    barrel,
    builtAt: Date.now(),
  };
}

function normaliseRelativePath(fromDir: string, relative: string): string {
  const parts = relative.replace(/^\.\//, '').split('/');
  const base = fromDir.split('/');
  for (const p of parts) {
    if (p === '..') base.pop();
    else if (p !== '.' && p !== '') base.push(p);
  }
  return base.join('/');
}

/**
 * Over-index selectors: every way a developer might describe the component gets
 * a lookup key pointing at the same file.
 */
export function selectorVariants(selector: string): string[] {
  const out = new Set<string>();
  const lc = selector.toLowerCase().trim();
  out.add(lc);

  for (const seg of lc.split(',')) {
    const s = seg.trim();
    if (!s) continue;
    out.add(s);
    const attrOnly = s.match(/^\[([\w-]+)\]$/);
    if (attrOnly) out.add(attrOnly[1]);
    const elemAttr = s.match(/^([\w-]+)\[([\w-]+)\]$/);
    if (elemAttr) {
      out.add(elemAttr[1]);
      out.add(elemAttr[2]);
    }
    if (/^[\w-]+$/.test(s)) out.add(s);
  }
  return Array.from(out);
}

/**
 * Resolve a user-supplied name to a file path. Tries selector → class name → filename.
 */
export function resolveName(idx: ComponentIndex, name: string): string | null {
  const lc = name.toLowerCase().trim();

  if (idx.bySelector.has(lc)) return idx.bySelector.get(lc)!;
  if (idx.byClassName.has(name)) return idx.byClassName.get(name)!;

  // Common class-name guesses for a given bare name
  for (const v of [name, `Pdk${name}`, `Pdk${name}Component`, `Pdk${name}Directive`]) {
    if (idx.byClassName.has(v)) return idx.byClassName.get(v)!;
  }

  const normalised = lc
    .replace(/^pdk-?/, '')
    .replace(/-?component$/, '')
    .replace(/-?directive$/, '')
    .replace(/-?pipe$/, '');
  if (idx.byFilename.has(normalised)) return idx.byFilename.get(normalised)!;
  if (idx.byFilename.has(lc)) return idx.byFilename.get(lc)!;

  // Last resort: substring match on filename keys
  for (const [k, path] of idx.byFilename) {
    if (k.includes(normalised) || normalised.includes(k)) return path;
  }

  return null;
}

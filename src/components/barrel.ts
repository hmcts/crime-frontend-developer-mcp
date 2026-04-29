/**
 * Barrel analyser — resolves the public export surface of `@cpp/pdk`.
 *
 * Two kinds of public export we care about:
 *
 *   1. Direct exports — the class name is usable via `import { Foo } from '@cpp/pdk'`.
 *      Source forms:
 *        - `export { Foo } from './foo.component';`
 *        - `export { Foo as Bar } from './foo.component';`   (rename — we index both)
 *        - `export * from './foo.component';`                 (wildcard — needs target resolution)
 *        - `export class Foo { ... }`                         (declared in the barrel itself)
 *
 *   2. Const-array exports — the convention of shipping a component plus its
 *      satellite directives as a single spreadable array, e.g.:
 *        `export const PdkTextarea = [PdkTextareaComponent, PdkResizeDirective, ...];`
 *      Consumers import the array name and spread it into their `imports` array.
 *      When both a const-array membership and a direct re-export exist for the
 *      same class, we report the const-array route because that's the idiomatic
 *      consumer pattern.
 *
 * Why this was rewritten:
 *   Yesterday's regex-only barrel parser missed `export * from './foo.component'`
 *   entirely. `PdkErrorSummaryComponent` is re-exported via `export *`, so it
 *   came back `not-exported` even though it's publicly available. Claude spotted
 *   the inconsistency and escalated via `pdk_get_exports`, resolving it — but
 *   that's one extra round-trip we shouldn't need.
 *
 *   This version uses the TypeScript AST for import/export statements (which
 *   are structurally simple) and resolves `export *` by reading the target
 *   file and walking ITS exports. One level of wildcard resolution is enough
 *   in practice — the PDK barrels are one-hop.
 */

import * as ts from 'typescript';

export type ExportKind = 'direct-export' | 'const-array' | 'not-exported';

export interface BarrelExportInfo {
  /**
   * The recommended import path for this class.
   *
   * - `'const-array'`     → import the first const array listed in `alsoInCollections`.
   *                         Place it directly in a standalone component's `imports: [PdkArrayName]`.
   *                         Angular flattens the array automatically since v14, so the
   *                         spread form `[...PdkArrayName]` is equivalent but unnecessary.
   * - `'direct-export'`   → import the class name directly from the package barrel.
   * - `'not-exported'`    → not reachable from any barrel file we analysed.
   *
   * When `kind === 'const-array'`, the idiomatic project convention is the const-array
   * import, even if the class is also independently re-exported (which is common — the
   * PDK does both for every feature module). See `alsoInCollections` and `directlyExported`.
   */
  kind: ExportKind;

  /**
   * Every const array this class is a member of, in source-discovery order. Empty
   * when `kind !== 'const-array'`.
   *
   * Most PDK classes belong to exactly one const array, but this is a `string[]`
   * rather than a single name so the rare multi-array case is represented honestly
   * rather than silently truncated to the first match.
   */
  alsoInCollections: string[];

  /**
   * True when the class is ALSO directly re-exported from the barrel (in addition
   * to being a const-array member).
   *
   * The PDK's idiomatic pattern is to both declare `export const PdkFoo = [A, B] as const`
   * AND `export { A, B }` in the same barrel file — meaning BOTH import forms are
   * valid. Consumers should still follow `kind` (const-array is the project
   * convention), but this flag tells them the direct-import form won't produce a
   * runtime error either.
   *
   * When `kind === 'direct-export'`, this is trivially true (the class IS directly
   * exported and not in any const array) — the field is still populated for uniformity.
   */
  directlyExported: boolean;
}

export interface BarrelAnalysis {
  exports: Map<string, BarrelExportInfo>;
  constArrays: Map<string, string[]>;
  directExports: Set<string>;
}

/**
 * Analyse a set of barrel files. `resolveRelativeFile` is a caller-supplied
 * function that reads a file referenced by relative path (e.g. `./foo.component`
 * from the barrel's location). It returns the source text, or null if the
 * target doesn't exist / can't be read. This lets the caller control
 * file-fetching (via the GitHub client with its cache, in production).
 */
export interface BarrelSource {
  path: string;
  content: string;
}

export function analyseBarrel(
  barrels: BarrelSource[],
  resolveRelativeFile?: (fromBarrel: string, relative: string) => string | null,
): BarrelAnalysis {
  const directExports = new Set<string>();
  const constArrays   = new Map<string, string[]>();

  for (const { path, content } of barrels) {
    const sf = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    sf.forEachChild(node => {
      // `export class Foo { ... }` declared in the barrel
      if (ts.isClassDeclaration(node) && node.name && hasExportModifier(node)) {
        directExports.add(node.name.text);
      }

      // `export const PdkFoo = [A, B];`      (plain)
      // `export const PdkFoo = [A, B] as const;`  (PDK's idiomatic form — readonly tuple)
      //
      // The `as const` wraps the array literal in a TypeAssertionExpression (TS)
      // or AsExpression (ES); either way, `decl.initializer` is NOT an
      // ArrayLiteralExpression directly — we must unwrap it first. Every const
      // array in the real PDK uses `as const`, so failing to unwrap here caused
      // our barrel analysis to miss 100% of const arrays.
      if (ts.isVariableStatement(node) && hasExportModifier(node)) {
        for (const decl of node.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name)) continue;
          if (!decl.name.text.startsWith('Pdk')) continue;

          const arrayLiteral = unwrapArrayLiteral(decl.initializer);
          if (!arrayLiteral) continue;

          const members = arrayLiteral.elements
            .map(e => e.getText())
            .map(s => s.replace(/^\.\.\./, '').trim())
            .filter(Boolean);
          constArrays.set(decl.name.text, members);
        }
      }

      // `export { Foo, Bar } from './x'` / `export { Foo as Bar } from './x'`
      // `export { Foo };`                  (without `from`)
      // `export * from './x'`
      if (ts.isExportDeclaration(node)) {
        const moduleSpec = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;

        // export * from './x'
        if (!node.exportClause && moduleSpec && resolveRelativeFile) {
          const target = resolveRelativeFile(path, moduleSpec);
          if (target !== null) {
            // Walk the target file, add every top-level `export class` to directExports.
            for (const name of collectDirectlyExportedClassNames(target)) {
              directExports.add(name);
            }
          }
          return;
        }

        // export { Foo, Bar [as Baz] } [from '...']
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const spec of node.exportClause.elements) {
            // We add the exported NAME (the right side of `as`, if present),
            // since that's what consumers import as.
            directExports.add(spec.name.text);
          }
        }
      }
    });
  }

  // Build the per-class export info.
  //
  // A class can be in MULTIPLE const arrays (rare but real — some PDK components
  // belong to both a feature-module array and an umbrella array). We collect
  // every membership into `alsoInCollections`, first-discovery order preserved.
  //
  // `kind` is `'const-array'` if the class appears in at least one const array;
  // `'direct-export'` otherwise (given at least one direct-export site).
  const membershipByClass = new Map<string, string[]>();
  for (const [arrayName, members] of constArrays) {
    for (const member of members) {
      let list = membershipByClass.get(member);
      if (!list) { list = []; membershipByClass.set(member, list); }
      if (!list.includes(arrayName)) list.push(arrayName);
    }
  }

  const exports = new Map<string, BarrelExportInfo>();

  for (const [className, arrays] of membershipByClass) {
    exports.set(className, {
      kind: 'const-array',
      alsoInCollections: arrays,
      directlyExported: directExports.has(className),
    });
  }
  for (const name of directExports) {
    if (!exports.has(name)) {
      exports.set(name, {
        kind: 'direct-export',
        alsoInCollections: [],
        directlyExported: true,
      });
    }
  }

  return { exports, constArrays, directExports };
}

export function resolveImport(analysis: BarrelAnalysis, className: string): BarrelExportInfo {
  return analysis.exports.get(className) ?? {
    kind: 'not-exported',
    alsoInCollections: [],
    directlyExported: false,
  };
}

// ─── helpers ────────────────────────────────────────────────────────────────

function hasExportModifier(node: ts.Node): boolean {
  // `export` is a modifier, not a separate node. ts.canHaveModifiers + getModifiers.
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  if (!modifiers) return false;
  return modifiers.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
}

/**
 * Unwrap a variable-declaration initializer to reach the underlying array
 * literal, if one is there. Handles:
 *   export const Foo = [A, B];                  // ArrayLiteralExpression directly
 *   export const Foo = [A, B] as const;         // AsExpression wrapping the array
 *   export const Foo = <const>[A, B];           // TypeAssertionExpression (older syntax)
 *   export const Foo = [A, B] satisfies X;      // SatisfiesExpression
 *   export const Foo: readonly X[] = [A, B];    // type annotation — no wrapping; still works
 *
 * Returns the ArrayLiteralExpression if one is reachable, or `undefined`.
 */
function unwrapArrayLiteral(
  node: ts.Expression | undefined,
): ts.ArrayLiteralExpression | undefined {
  if (!node) return undefined;
  if (ts.isArrayLiteralExpression(node)) return node;
  if (ts.isAsExpression(node))            return unwrapArrayLiteral(node.expression);
  if (ts.isTypeAssertionExpression(node)) return unwrapArrayLiteral(node.expression);
  if (ts.isSatisfiesExpression(node))     return unwrapArrayLiteral(node.expression);
  if (ts.isParenthesizedExpression(node)) return unwrapArrayLiteral(node.expression);
  return undefined;
}

function collectDirectlyExportedClassNames(src: string): string[] {
  const sf = ts.createSourceFile('tmp.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names: string[] = [];
  sf.forEachChild(node => {
    if (ts.isClassDeclaration(node) && node.name && hasExportModifier(node)) {
      names.push(node.name.text);
    }
    if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name && hasExportModifier(node)) {
      names.push(node.name.text);
    }
    // Re-export from another file: export { X } from '...'
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const spec of node.exportClause.elements) {
        names.push(spec.name.text);
      }
    }
  });
  return names;
}

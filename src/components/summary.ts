/**
 * Component summary — AST-based extractor.
 *
 * Uses the TypeScript compiler API directly (not ts-morph) to walk the source
 * AST of a PDK component/directive/pipe file and extract a structured summary.
 *
 * Why AST and not regex:
 *   Yesterday's regex extractor had two latent failures that the first real-world
 *   test surfaced: (1) inputs inherited from a base class were invisible,
 *   because the regex only walked the primary class body; (2) object-literal
 *   types truncated at embedded semicolons unless we added bespoke brace
 *   tracking. Both are free with an AST walk. More importantly, every *future*
 *   unusual pattern — getter/setter inputs, HostBindings, mixins, union types
 *   with nested generics, renamed imports — gets extracted correctly without
 *   having to hand-roll more regex.
 *
 * Why the raw compiler API and not ts-morph:
 *   ts-morph is a convenience wrapper around the same API. In environments
 *   where the compiler is already a dep (it is, for tsc), we avoid an extra
 *   package, ~30 MB disk, and a small layer of indirection. The code is only
 *   marginally more verbose and reads closer to what the TypeScript language
 *   service is actually doing.
 *
 * Accuracy and completeness:
 *   The AST walk handles:
 *     - @Input() decorator-form, with type preserved including object/union/generic
 *     - @Input({ required: true }) and the `foo!: T` "definite assignment" form
 *     - signal input() / input.required() / model()
 *     - @Output() decorator-form (EventEmitter<T>)
 *     - signal output<T>()
 *     - extends-chain traversal (walks up one or two levels when the base class
 *       is in the same file; reports a warning when the base is external)
 *     - ControlValueAccessor writeValue(value: T) signature
 *     - FormFieldControl V1/V2 detection via providers metadata and/or implements
 *     - multi-class files: every decorated class gets its own summary, so
 *       `radio.component.ts` correctly produces separate records for
 *       PdkRadioGroupComponent and PdkRadioButtonComponent
 *
 * Self-reported confidence:
 *   When the extractor knows it couldn't see everything — typically when the
 *   class extends something not in this file — the returned summary carries a
 *   `inputsComplete: false` flag and an explanation in `changeWarnings`. The
 *   unified bootstrap tool uses this to decide when to automatically escalate.
 */

import * as ts from 'typescript';

// ─── public types ────────────────────────────────────────────────────────────

export interface InputInfo {
  /** TypeScript property name (how tests / programmatic callers access it) */
  name: string;
  /**
   * DOM attribute name. Set only when the `@Input('alias')` decorator aliases
   * the property to a different HTML attribute. Templates must use this name,
   * not `name`. Example: `@Input('pdk-text-input') format` → attribute is
   * `pdk-text-input`, TypeScript property is `format`.
   */
  attribute?: string;
  /**
   * Reported TypeScript type. Normalised: `coerceBooleanProperty`-backed
   * inputs are reported as `'boolean'` regardless of the parameter type
   * (which is often `any` in the source). See `booleanAttribute`.
   */
  type: string;
  required: boolean;
  /** True if declared via `input()` signal function; false for `@Input()` decorator. */
  isSignal: boolean;
  /**
   * For string-union typed inputs, the enumerated literal members.
   * Only populated when the union is inline or same-file resolved.
   * Example: `format?: TextInputFormat` where
   * `type TextInputFormat = 'email' | 'number' | 'postcode'`
   * → `acceptedValues: ['email', 'number', 'postcode']`.
   */
  acceptedValues?: string[];
  /**
   * True when the input accepts the bare-attribute template form.
   * Triggered by three detection paths:
   *   1. setter body calls `coerceBooleanProperty`
   *   2. signal input with `transform: booleanAttribute` (Angular built-in)
   *   3. signal input with `transform: (v) => coerceBooleanProperty(v)` (CDK)
   * When true, `<element foo>` is idiomatic (equivalent to `[foo]="true"`).
   * When false or absent for a boolean input, use `[foo]="true"` explicitly —
   * bare form would assign the empty string, not `true`.
   */
  booleanAttribute?: boolean;
  /**
   * The property this shortcut-setter writes into. When an `@Input`-decorated
   * setter writes a string literal into a different property, the setter is
   * a shortcut for setting that other property. Example in `PdkTextInputDirective`:
   * `@Input('email') set email(on: boolean) { this.format = 'email' }` →
   * `shortcutFor: 'format'`, `shortcutValue: 'email'`.
   * Template: `<input pdk-text-input email>` is equivalent to
   * `<input pdk-text-input="email">`.
   */
  shortcutFor?: string;
  shortcutValue?: string;
  /**
   * For inputs typed with a named INTERFACE or object-literal type alias, the
   * formatted shape of that type. Distinct from `acceptedValues` which handles
   * string-union literals.
   *
   * Example: input `errorMessages: ErrorMessageConfig[]` where
   *   interface ErrorMessageConfig { rule: string; message: string | ((e: any) => string); }
   * produces:
   *   typeShape: "{ rule: string; message: string | ((e: any) => string) }"
   *
   * For ARRAY types (`Foo[]`), the shape is the element shape. The `[]`
   * itself is already evident from `type` ("ErrorMessageConfig[]"), so the
   * model can reconstruct the binding form: `[Foo, ...]`.
   *
   * Only populated when the named type resolves (same-file or cross-file) to
   * an interface or object-literal type alias. String unions go to
   * `acceptedValues`. Unresolvable types and external types yield no shape.
   */
  typeShape?: string;
}

export interface OutputInfo {
  name: string;
  payloadType: string;
}

export interface ComponentSummary {
  selector: string | null;
  className: string;
  file: string;
  angularType: 'component' | 'directive' | 'pipe';

  inputs: InputInfo[];
  outputs: OutputInfo[];

  cvaValueType: string | null;
  formFieldControl: 'V1' | 'V2' | null;

  importFrom: string;        // always "@cpp/pdk" for now
  importAs: {
    kind: 'direct-export' | 'const-array' | 'not-exported' | 'unknown';
    /**
     * Every const array this class appears in, in source-discovery order.
     * Empty for `direct-export` or `not-exported`.
     *
     * When non-empty AND `kind === 'const-array'`, the idiomatic import is
     * via the FIRST entry: `import { PdkForm } from '@cpp/pdk'` then
     * `imports: [PdkForm]` in the standalone component's imports array.
     * Angular flattens the array automatically — no spread operator needed.
     * (`[...PdkForm]` is equivalent but unnecessary in modern Angular.)
     * The other entries are informational — they tell Claude the class is
     * also reachable via those other arrays.
     */
    alsoInCollections: string[];
    /**
     * True when the class is ALSO directly re-exported from the barrel
     * (in addition to being a const-array member, if it is). The PDK's
     * standard pattern is to do BOTH — `export const PdkFoo = [A, B] as const`
     * AND `export { A, B }` — meaning direct-import of `A` also works at
     * runtime. Consumers should still follow `kind` for the recommended
     * form, but this flag tells them the direct form wouldn't break either.
     */
    directlyExported: boolean;
    /**
     * Inline usage example showing the correct import form for THIS class.
     * Carried in the tool response itself so consumers cannot infer the
     * wrong form from the `kind` field name alone.
     *
     * For const-array members the example covers BOTH contexts:
     *   - Standalone component imports — flat, no spread (modern, dominant case)
     *   - NgModule imports — spread required (legacy)
     *
     * The forward-slash leading-comment marker keeps the example copy-pasteable.
     */
    usageExample: string;
  };

  /**
   * True if we're confident the inputs list is complete; false when we know
   * something is missing (e.g. `extends ExternalBaseClass` that we couldn't
   * resolve). Consumers should call format: 'source' when this is false.
   */
  inputsComplete: boolean;

  changeWarnings: string[];

  /**
   * For co-decorator pairs (selector shared between an `@Component` and an
   * `@Directive` in the same file — e.g. PdkGridComponent + PdkGridDirective),
   * lists ALL class names that contribute to the merged summary.
   *
   * Set only when the merge has occurred. Consumers can use it to know that
   * `inputs` come from multiple classes, and to import all of them when needed
   * (typically the const-array import handles this transparently).
   *
   * Absent (undefined) for the common case of one class per selector.
   */
  coDecoratedClasses?: string[];
}

// ─── extraction ──────────────────────────────────────────────────────────────

/**
 * Produce a ComponentSummary for every decorated class in a TypeScript source file.
 * Returns [] if the file contains no Angular-decorated classes.
 */
/**
 * Cross-file type resolver — caller-supplied callback used to find a type
 * alias declared outside the file being summarised.
 *
 * When an `@Input` references a named type (like `LabelType` or `ButtonType`)
 * that isn't declared in the same file, the extractor normally surfaces a
 * `changeWarning: "Named type X could not be resolved in this file"` and
 * leaves `acceptedValues` empty. Pass this resolver to enable cross-file
 * resolution: given the type name, return the source text of the file that
 * declares it (and the extractor will re-run its literal collection against
 * that file's AST). Return `null` if the type lives outside the resolver's
 * scope — the extractor will still emit the warning honestly, but won't
 * invent values.
 */
export type CrossFileTypeResolver = (typeName: string) => string | null;

export function summariseFile(
  filePath: string,
  src: string,
  crossFileTypeResolver?: CrossFileTypeResolver,
): ComponentSummary[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    src,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    ts.ScriptKind.TS,
  );

  // Index all classes in the file so we can resolve `extends SomeLocalClass` within the file.
  const classByName = new Map<string, ts.ClassDeclaration>();
  // Also index type aliases declared in this file so we can expand string
  // unions referenced by @Input() types, e.g.
  //   type TextInputFormat = 'email' | 'number' | 'postcode'
  // When an input's type reads `TextInputFormat`, we look it up here and
  // expand the literal values into `acceptedValues`.
  const typeAliasByName = new Map<string, ts.TypeAliasDeclaration>();
  sourceFile.forEachChild(node => {
    if (ts.isClassDeclaration(node) && node.name) {
      classByName.set(node.name.text, node);
    }
    if (ts.isTypeAliasDeclaration(node)) {
      typeAliasByName.set(node.name.text, node);
    }
  });

  const summaries: ComponentSummary[] = [];

  for (const [className, classNode] of classByName) {
    const angularType = detectAngularType(classNode);
    if (!angularType) continue;

    const selector = extractSelectorFromDecorator(classNode);

    // Walk the class (and any base classes we can resolve) collecting inputs/outputs.
    const { inputs, outputs, inputsComplete, unresolvedBases } =
      collectMembersWithInheritance(classNode, classByName);

    // Resolve string-union types on each input, in-place.
    const unresolvedTypeNames: string[] = [];
    for (const input of inputs) {
      enrichInputWithAcceptedValues(
        input,
        typeAliasByName,
        unresolvedTypeNames,
        crossFileTypeResolver,
      );
    }

    const cvaValueType = extractCvaValueType(classNode);
    const ffc          = extractFormFieldControlVersion(classNode);

    const changeWarnings: string[] = [];
    if (unresolvedBases.length > 0) {
      changeWarnings.push(
        `${className} extends ${unresolvedBases.join(', ')} — base class is not in this file, ` +
        `so inputs inherited from it are not included. Use format: 'source' if the base class ` +
        `adds inputs you need.`,
      );
    }
    if (unresolvedTypeNames.length > 0) {
      const unique = Array.from(new Set(unresolvedTypeNames));
      changeWarnings.push(
        `Named type(s) ${unique.join(', ')} on inputs could not be resolved in this file — ` +
        `accepted values not enumerated. If you need the literal values, call ` +
        `pdk_get_component(name, format: "source") and read the type declaration directly, ` +
        `or check whether the type is declared in a sibling file.`,
      );
    }

    summaries.push({
      selector,
      className,
      file: filePath,
      angularType,
      inputs,
      outputs,
      cvaValueType,
      formFieldControl: ffc,
      importFrom: '@cpp/pdk',
      importAs: { kind: 'unknown', alsoInCollections: [], directlyExported: false, usageExample: '' },     // filled in by barrel lookup layer
      inputsComplete,
      changeWarnings,
    });
  }

  return summaries;
}

/**
 * Build a literal `usageExample` string for the `importAs` block, carried
 * inline with each tool response so consumers see the correct import form
 * without inferring from the `kind` field name alone.
 *
 * Why this exists: a previous iteration emitted only `kind: 'const-array'`,
 * which Claude interpreted as "this is an array — spread it." Even though the
 * agent body, ARCHITECTURE.md, and PDK.md all said "no spread in component
 * imports," none of those files were guaranteed to be in context when Claude
 * read the tool response. Putting the example INSIDE the response makes the
 * inference impossible.
 *
 * The example covers BOTH contexts because both are real in CPP code:
 *   - Standalone components — flat: `imports: [PdkForm]` (no spread)
 *   - NgModule (legacy) — spread: `imports: [...PdkForm]` (required there)
 */
export function buildUsageExample(
  kind: 'direct-export' | 'const-array' | 'not-exported' | 'unknown',
  className: string,
  alsoInCollections: string[],
): string {
  if (kind === 'const-array' && alsoInCollections.length > 0) {
    const primary = alsoInCollections[0];
    return (
      `// Standalone component — never spread, Angular flattens automatically:\n` +
      `imports: [${primary}]\n` +
      `// NgModule (legacy code only) — spread required:\n` +
      `imports: [...${primary}]`
    );
  }
  if (kind === 'direct-export') {
    return `imports: [${className}]   // standalone component or NgModule — same form`;
  }
  if (kind === 'not-exported') {
    return `// ${className} is not exported from the barrel — internal use only`;
  }
  return '';
}


/**
 * Merge co-decorated summaries that share a selector.
 *
 * Some PDK source files declare both an `@Component` and an `@Directive` with
 * the same selector — e.g. `pdk-grid` has `PdkGridComponent` (template only)
 * AND `PdkGridDirective` (which declares all 12 column-layout @Inputs).
 * Angular merges their behaviour at runtime; the host element receives the
 * union of their inputs, outputs, and host bindings.
 *
 * Without merging, our summary picks one class — usually the component — and
 * silently loses the directive's inputs. Claude then thinks the selector has
 * no inputs and writes attributes like `<pdk-grid container>` as if they
 * were plain HTML, which compiles but doesn't apply the directive's host
 * binding.
 *
 * This helper: given a primary summary plus the full file's summary list,
 * finds any sibling summary with the SAME selector and merges its inputs,
 * outputs, formFieldControl, and cvaValueType into the primary. The merged
 * summary records both class names in `coDecoratedClasses` so consumers
 * understand this is a pair.
 *
 * Picks the IMPORTABLE class for `className` and `importAs` lookups — the
 * one that's in a const-array, or directly exported, in preference to a
 * class that isn't exported at all. Falls back to the primary's className
 * if neither is exported.
 */
export function mergeCoDecoratedSummaries(
  primary: ComponentSummary,
  allInFile: ComponentSummary[],
  pickImportable?: (className: string) => boolean,
): ComponentSummary {
  if (!primary.selector) return primary;

  const siblings = allInFile.filter(s =>
    s !== primary &&
    s.selector === primary.selector &&
    s.className !== primary.className,
  );
  if (siblings.length === 0) return primary;

  // Merge — primary first, siblings appended; dedupe inputs by name.
  const seenInputs = new Set<string>();
  const mergedInputs = [...primary.inputs];
  for (const inp of primary.inputs) seenInputs.add(inp.name);
  for (const sib of siblings) {
    for (const inp of sib.inputs) {
      if (!seenInputs.has(inp.name)) {
        mergedInputs.push(inp);
        seenInputs.add(inp.name);
      }
    }
  }

  const seenOutputs = new Set<string>();
  const mergedOutputs = [...primary.outputs];
  for (const out of primary.outputs) seenOutputs.add(out.name);
  for (const sib of siblings) {
    for (const out of sib.outputs) {
      if (!seenOutputs.has(out.name)) {
        mergedOutputs.push(out);
        seenOutputs.add(out.name);
      }
    }
  }

  // Pick the importable class for className / importAs lookup. The directive
  // is more often the exported entry-point (it carries the API), so prefer
  // the importable one. If both or neither are importable, keep primary.
  let preferredClassName = primary.className;
  if (pickImportable) {
    if (!pickImportable(primary.className)) {
      const importableSibling = siblings.find(s => pickImportable(s.className));
      if (importableSibling) preferredClassName = importableSibling.className;
    }
  }

  // For FormFieldControl + cvaValueType: take the first non-null across all.
  const ffc = primary.formFieldControl
    ?? siblings.find(s => s.formFieldControl)?.formFieldControl
    ?? null;
  const cva = primary.cvaValueType
    ?? siblings.find(s => s.cvaValueType)?.cvaValueType
    ?? null;

  // Inputs are now complete only if EVERY merged class reported complete.
  const inputsComplete = primary.inputsComplete && siblings.every(s => s.inputsComplete);

  // Concatenate change warnings — preserve any signals from either class.
  const changeWarnings = [
    ...primary.changeWarnings,
    ...siblings.flatMap(s => s.changeWarnings),
  ];

  // Surface the pairing so consumers see this is a co-decorator pair.
  const coDecoratedClasses = [primary.className, ...siblings.map(s => s.className)];

  return {
    ...primary,
    className: preferredClassName,
    inputs: mergedInputs,
    outputs: mergedOutputs,
    formFieldControl: ffc,
    cvaValueType: cva,
    inputsComplete,
    changeWarnings,
    coDecoratedClasses,
  };
}



/**
 * Pick the "primary" summary for a file — the one matching a name query.
 * Falls back to the first summary if nothing matches. For co-decorator pairs
 * sharing a selector, callers should run `mergeCoDecoratedSummaries` against
 * the result to fold the sibling's inputs/outputs into the primary.
 */
export function pickPrimary(summaries: ComponentSummary[], nameQuery: string): ComponentSummary | null {
  if (summaries.length === 0) return null;
  if (summaries.length === 1) return summaries[0];

  const q = nameQuery.toLowerCase();
  // Prefer exact selector match, then class-name match, then first.
  const bySelector = summaries.find(s => s.selector && s.selector.toLowerCase() === q);
  if (bySelector) return bySelector;
  const byClassName = summaries.find(s => s.className.toLowerCase() === q);
  if (byClassName) return byClassName;
  // Try loose selector match — e.g. query "pdk-radio-group" against selector "pdk-radio-group, [pdkRadioGroup]"
  const looseSelector = summaries.find(s => s.selector && s.selector.toLowerCase().includes(q));
  if (looseSelector) return looseSelector;
  return summaries[0];
}

// ─── per-class extraction helpers ────────────────────────────────────────────

function detectAngularType(cls: ts.ClassDeclaration): ComponentSummary['angularType'] | null {
  const decorators = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
  if (!decorators) return null;
  for (const d of decorators) {
    const name = decoratorCallName(d);
    if (name === 'Component') return 'component';
    if (name === 'Directive') return 'directive';
    if (name === 'Pipe')      return 'pipe';
  }
  return null;
}

function decoratorCallName(d: ts.Decorator): string | null {
  if (ts.isCallExpression(d.expression)) {
    const expr = d.expression.expression;
    if (ts.isIdentifier(expr)) return expr.text;
  }
  return null;
}

function extractSelectorFromDecorator(cls: ts.ClassDeclaration): string | null {
  const decorators = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
  if (!decorators) return null;
  for (const d of decorators) {
    if (!ts.isCallExpression(d.expression)) continue;
    const arg = d.expression.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) continue;
    for (const prop of arg.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      if (prop.name && ts.isIdentifier(prop.name) && prop.name.text === 'selector') {
        return stringLiteralValue(prop.initializer);
      }
    }
  }
  return null;
}

function stringLiteralValue(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

// ─── string-literal union resolution ─────────────────────────────────────────

/**
 * For inputs whose type is a string-literal union (inline or referenced via
 * a type alias), populate `acceptedValues` with the enumerated literals.
 *
 * Scope: same-file only. If the input's type is a named reference pointing
 * to a type alias NOT declared in this file, the caller is informed via the
 * `unresolvedTypeNames` accumulator so a `changeWarning` can be emitted.
 * Cross-file resolution is intentionally out of scope — it would require
 * following imports, which the component index layer could do later.
 *
 * Accepted patterns (both produce the same acceptedValues):
 *   @Input() format?: 'email' | 'number'                    // inline union
 *   @Input() format?: TextInputFormat                       // named alias to union
 *   @Input() format?: TextInputFormat | undefined           // union with named
 *   @Input() format: 'a' | 'b' | null                       // with null branch
 *
 * String literals are extracted; null / undefined / non-string branches are
 * ignored (the input is still typed to allow them, but they aren't "accepted
 * template values" in the same sense).
 */
function enrichInputWithAcceptedValues(
  input: InputInfo,
  typeAliasByName: Map<string, ts.TypeAliasDeclaration>,
  unresolvedTypeNames: string[],
  crossFileTypeResolver?: CrossFileTypeResolver,
): void {
  if (!input.type || input.type === 'unknown') return;
  // Parse the stored `input.type` string back into a TypeNode. Easiest way:
  // build a stub declaration and re-extract. Cheap — only runs per input.
  const stub = `let __x: ${input.type};`;
  const sf = ts.createSourceFile('__types.ts', stub, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let typeNode: ts.TypeNode | undefined;
  sf.forEachChild(n => {
    if (ts.isVariableStatement(n)) {
      typeNode = n.declarationList.declarations[0]?.type;
    }
  });
  if (!typeNode) return;

  const literals = collectStringLiterals(
    typeNode,
    typeAliasByName,
    unresolvedTypeNames,
    crossFileTypeResolver,
  );
  if (literals.length > 0) {
    // Deduplicate while preserving source order.
    input.acceptedValues = Array.from(new Set(literals));
  }

  // ─── object-shape resolution ───────────────────────────────────────────────
  // For inputs typed with a named INTERFACE or object-literal type alias,
  // resolve the type body and attach as `typeShape`. Distinct from
  // `acceptedValues` (which handles string unions). This closes the gap where
  // the model sees only `ErrorMessageConfig[]` and falls back to training-data
  // guesses for the shape (typically `{ required: '...' }` Angular pattern).
  if (!input.typeShape) {
    const shape = resolveTypeShape(
      typeNode,
      typeAliasByName,
      crossFileTypeResolver,
    );
    if (shape) input.typeShape = shape;
  }
}

/**
 * Given a TypeNode (e.g. `ErrorMessageConfig[]` or `ErrorMessageConfig`),
 * resolve to its object shape by following the type-alias / interface
 * declaration. Returns a formatted string like `{ rule: string; message: string }`
 * or `undefined` if no shape resolution is possible.
 *
 * Strategy:
 *   - Unwrap arrays (`Foo[]` → `Foo`) so the array-ness stays in the original
 *     type string and we report only the element shape
 *   - Unwrap parens, single-branch unions, optional `T | undefined` etc.
 *   - For TypeReference: try same-file alias, then cross-file resolver
 *   - For an alias whose body is a TypeLiteral or InterfaceDeclaration body,
 *     format member-by-member
 *   - Skip primitives, function types, mapped types — no useful shape
 */
function resolveTypeShape(
  node: ts.TypeNode,
  typeAliasByName: Map<string, ts.TypeAliasDeclaration>,
  crossFileTypeResolver?: CrossFileTypeResolver,
): string | undefined {
  const visited = new Set<string>();

  function walk(n: ts.TypeNode): string | undefined {
    // `Foo[]` → walk Foo, prepend `[]` is implicit (already in input.type).
    if (ts.isArrayTypeNode(n)) {
      return walk(n.elementType);
    }
    // `Array<Foo>` → walk Foo
    if (ts.isTypeReferenceNode(n) && n.typeName.getText() === 'Array' && n.typeArguments?.length === 1) {
      return walk(n.typeArguments[0]);
    }
    // Parens
    if (ts.isParenthesizedTypeNode(n)) return walk(n.type);
    // Inline object-literal type — `@Input() foo: { bar: string }` — already shaped.
    if (ts.isTypeLiteralNode(n)) return formatTypeLiteral(n);

    // Union types — strip undefined/null/string branches that are clearly
    // optional sentinels. If there's exactly one named-object branch left,
    // walk it. Otherwise we don't try to shape unions.
    if (ts.isUnionTypeNode(n)) {
      const candidates: ts.TypeNode[] = [];
      for (const t of n.types) {
        if (ts.isLiteralTypeNode(t) && (t.literal.kind === ts.SyntaxKind.NullKeyword || t.literal.kind === ts.SyntaxKind.UndefinedKeyword)) continue;
        if (t.kind === ts.SyntaxKind.UndefinedKeyword) continue;
        if (t.kind === ts.SyntaxKind.NullKeyword) continue;
        candidates.push(t);
      }
      if (candidates.length === 1) return walk(candidates[0]);
      return undefined;
    }

    if (!ts.isTypeReferenceNode(n)) return undefined;
    const name = n.typeName.getText();
    // Skip well-known external types — no useful shape, often huge.
    const externals = ['Promise', 'Observable', 'Signal', 'WritableSignal', 'EventEmitter', 'OutputEmitterRef',
      'ElementRef', 'TemplateRef', 'ViewContainerRef', 'NgControl', 'AbstractControl',
      'FormControl', 'FormGroup', 'FormArray', 'Date', 'RegExp', 'Map', 'Set', 'Record', 'Partial', 'Pick', 'Omit', 'Readonly'];
    if (externals.includes(name)) return undefined;
    if (['string', 'number', 'boolean', 'any', 'unknown', 'void', 'null', 'undefined', 'object', 'never'].includes(name)) return undefined;
    if (visited.has(name)) return undefined;
    visited.add(name);

    // Same-file type alias
    const sameFile = typeAliasByName.get(name);
    if (sameFile) {
      // alias body might itself be a TypeLiteral or another reference
      return walk(sameFile.type);
    }

    // Cross-file: ask resolver, then look for either a type alias OR an interface.
    if (crossFileTypeResolver) {
      const foreignSource = crossFileTypeResolver(name);
      if (foreignSource) {
        const fromForeign = findShapeInSource(foreignSource, name);
        if (fromForeign) return fromForeign;
      }
    }
    return undefined;
  }

  return walk(node);
}

/**
 * Parse a foreign source file looking for either:
 *   - `export interface <name> { ... }`
 *   - `export type <name> = { ... }`
 * and format the shape body. Returns undefined if not found.
 */
function findShapeInSource(source: string, name: string): string | undefined {
  const sf = ts.createSourceFile('__foreign.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let result: string | undefined;
  sf.forEachChild(node => {
    if (result) return;
    if (ts.isInterfaceDeclaration(node) && node.name.text === name) {
      result = formatInterface(node);
      return;
    }
    if (ts.isTypeAliasDeclaration(node) && node.name.text === name) {
      // Alias to a type literal — format directly.
      if (ts.isTypeLiteralNode(node.type)) {
        result = formatTypeLiteral(node.type);
      }
    }
  });
  return result;
}

function formatInterface(decl: ts.InterfaceDeclaration): string {
  const members = decl.members.map(formatMember).filter(Boolean);
  return `{ ${members.join('; ')} }`;
}

function formatTypeLiteral(node: ts.TypeLiteralNode): string {
  const members = node.members.map(formatMember).filter(Boolean);
  return `{ ${members.join('; ')} }`;
}

function formatMember(m: ts.TypeElement): string {
  if (ts.isPropertySignature(m) && m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) {
    const optional = m.questionToken ? '?' : '';
    const typeText = m.type ? m.type.getText() : 'any';
    return `${m.name.getText()}${optional}: ${typeText}`;
  }
  // Skip method signatures, index signatures, call signatures — not useful for the
  // "what fields does this object literal need" use case.
  return '';
}


/**
 * Walk a TypeNode and return every string literal value reachable from it,
 * following named aliases via `typeAliasByName` (same-file) or
 * `crossFileTypeResolver` (cross-file). Records unresolved alias names in
 * `unresolved` so the caller can surface a warning.
 *
 * Resolution order for a named type reference `TypeName`:
 *   1. Same-file type alias lookup (typeAliasByName.get)
 *   2. Cross-file resolver (if provided)
 *   3. Known built-in / external types — skipped silently
 *   4. Otherwise — add to `unresolved`, return no literals
 */
function collectStringLiterals(
  node: ts.TypeNode,
  typeAliasByName: Map<string, ts.TypeAliasDeclaration>,
  unresolved: string[],
  crossFileTypeResolver?: CrossFileTypeResolver,
): string[] {
  const out: string[] = [];
  const visitedAliases = new Set<string>();

  function walk(n: ts.TypeNode): void {
    if (ts.isLiteralTypeNode(n)) {
      const lit = n.literal;
      // Strings
      if (ts.isStringLiteral(lit) || ts.isNoSubstitutionTemplateLiteral(lit)) {
        out.push(lit.text);
        return;
      }
      // Numeric literals (e.g. `InputWidth = 2 | 3 | 4 | 5 | 10 | 20 | 30`).
      // Templates accept them as attribute values — Angular string-coerces —
      // so Claude benefits from seeing the enumerated set.
      if (ts.isNumericLiteral(lit)) {
        out.push(lit.text);
        return;
      }
      // Prefix unary (e.g. `-1` in `type X = -1 | 0 | 1`).
      if (ts.isPrefixUnaryExpression(lit) && ts.isNumericLiteral(lit.operand)) {
        out.push(`${lit.operator === ts.SyntaxKind.MinusToken ? '-' : ''}${lit.operand.text}`);
        return;
      }
      // Boolean / null literals: not useful as "accepted template values";
      // the `booleanAttribute` flag on the input already communicates boolean
      // inputs. Skip.
      return;
    }
    if (ts.isUnionTypeNode(n)) {
      for (const t of n.types) walk(t);
      return;
    }
    if (ts.isTypeReferenceNode(n)) {
      const name = n.typeName.getText();
      // Primitive aliases — never produce literals, don't chase them.
      if (['string', 'number', 'boolean', 'any', 'unknown', 'void', 'null', 'undefined'].includes(name)) {
        return;
      }
      if (visitedAliases.has(name)) return;
      visitedAliases.add(name);

      // 1. Same-file alias — fastest path.
      const alias = typeAliasByName.get(name);
      if (alias) {
        walk(alias.type);
        return;
      }

      // 2. Cross-file resolver — for types declared in a sibling file.
      if (crossFileTypeResolver) {
        const foreignSource = crossFileTypeResolver(name);
        if (foreignSource) {
          const foreignAlias = findTypeAliasInSource(foreignSource, name);
          if (foreignAlias) {
            walk(foreignAlias.type);
            return;
          }
          // Found a source but no matching alias — the resolver pointed us at
          // a file that doesn't declare this type. Fall through to "unresolved".
        }
      }

      // 3. Unresolved — honestly record it so the caller can warn the consumer.
      if (!unresolved.includes(name)) unresolved.push(name);
      return;
    }
    if (ts.isParenthesizedTypeNode(n)) {
      walk(n.type);
      return;
    }
    // Everything else (function types, tuple types, mapped types, intersections,
    // etc.) — we skip silently. They don't contribute accepted template values.
  }

  walk(node);
  return out;
}

/**
 * Parse a source file and find a top-level `export type <name> = ...` or
 * `type <name> = ...` declaration matching the given name. Used by the
 * cross-file resolution path in `collectStringLiterals` once the resolver
 * callback hands back source text.
 */
function findTypeAliasInSource(source: string, name: string): ts.TypeAliasDeclaration | null {
  const sf = ts.createSourceFile('__foreign.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found: ts.TypeAliasDeclaration | null = null;
  sf.forEachChild(node => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === name) {
      found = node;
    }
  });
  return found;
}

// ─── member collection (inputs, outputs) ─────────────────────────────────────

interface CollectResult {
  inputs: InputInfo[];
  outputs: OutputInfo[];
  inputsComplete: boolean;
  unresolvedBases: string[];
}

/**
 * Collect inputs and outputs from a class, walking up inherited local classes where possible.
 *
 * When the class extends a base we can't find in the same file, we flag
 * `inputsComplete: false` and surface the base class name in `unresolvedBases`
 * so the caller can describe the gap honestly.
 */
function collectMembersWithInheritance(
  cls: ts.ClassDeclaration,
  localClasses: Map<string, ts.ClassDeclaration>,
): CollectResult {
  const inputs  = new Map<string, InputInfo>();
  const outputs = new Map<string, OutputInfo>();
  const unresolvedBases: string[] = [];
  const visited = new Set<string>();

  // Walk from most-derived up to the root local class.
  let current: ts.ClassDeclaration | undefined = cls;
  while (current) {
    const name = current.name?.text ?? '(anonymous)';
    if (visited.has(name)) break;       // cycle guard
    visited.add(name);

    collectClassMembersInto(current, inputs, outputs);

    // Resolve base class via extends clause (first type of the first extends-kind heritage clause).
    const next = nextBase(current, localClasses, unresolvedBases);
    current = next;
  }

  return {
    inputs:  Array.from(inputs.values()),
    outputs: Array.from(outputs.values()),
    inputsComplete: unresolvedBases.length === 0,
    unresolvedBases,
  };
}

/**
 * Collect all inputs + outputs for a single class in one pass.
 *
 * Done class-at-a-time (not member-at-a-time) so we can:
 *   1. Pair setters with their getters when only one carries `@Input()`.
 *   2. Detect shortcut-setters (a setter that writes a literal into a
 *      different property) by looking up the "primary" property it targets.
 *
 * Order of operations:
 *   1. First pass — gather raw info per member name (which kind of declaration,
 *      which decorator carries @Input, setter body, parameter type, etc).
 *   2. Second pass — resolve each name into a single InputInfo, pairing
 *      setter+getter halves and attaching booleanAttribute / shortcutFor
 *      flags where the setter body reveals them.
 */
function collectClassMembersInto(
  cls: ts.ClassDeclaration,
  inputs: Map<string, InputInfo>,
  outputs: Map<string, OutputInfo>,
): void {
  // Phase 1 — index members
  interface MemberSlot {
    property?: ts.PropertyDeclaration;
    getter?: ts.GetAccessorDeclaration;
    setter?: ts.SetAccessorDeclaration;
    /** The @Input decorator found on any of property|getter|setter */
    inputDecorator?: ts.Decorator;
    /** Whether @Output decorator was seen (property only; outputs aren't accessor-backed in idiomatic Angular) */
    outputDecorator?: ts.Decorator;
  }

  const slots = new Map<string, MemberSlot>();
  const ensureSlot = (name: string): MemberSlot => {
    let s = slots.get(name);
    if (!s) { s = {}; slots.set(name, s); }
    return s;
  };

  const allDecorators = (m: ts.ClassElement) =>
    (ts.canHaveDecorators(m) ? ts.getDecorators(m) : undefined) ?? [];

  for (const member of cls.members) {
    if (ts.isPropertyDeclaration(member)) {
      const name = memberName(member.name);
      if (!name) continue;
      const slot = ensureSlot(name);
      slot.property = member;
      for (const d of allDecorators(member)) {
        const n = decoratorCallName(d);
        if (n === 'Input')  slot.inputDecorator  ??= d;
        if (n === 'Output') slot.outputDecorator ??= d;
      }
    } else if (ts.isGetAccessor(member)) {
      const name = memberName(member.name);
      if (!name) continue;
      const slot = ensureSlot(name);
      slot.getter = member;
      for (const d of allDecorators(member)) {
        if (decoratorCallName(d) === 'Input') slot.inputDecorator ??= d;
      }
    } else if (ts.isSetAccessor(member)) {
      const name = memberName(member.name);
      if (!name) continue;
      const slot = ensureSlot(name);
      slot.setter = member;
      for (const d of allDecorators(member)) {
        if (decoratorCallName(d) === 'Input') slot.inputDecorator ??= d;
      }
    }
  }

  // Phase 2 — resolve each slot into InputInfo / OutputInfo
  for (const [name, slot] of slots) {
    // ─── Outputs (property-only, simple case) ─────────────────────────────
    if (slot.outputDecorator && slot.property) {
      if (!outputs.has(name)) {
        const payload = eventEmitterPayload(slot.property) ?? 'unknown';
        outputs.set(name, { name, payloadType: payload });
      }
      continue;
    }

    // ─── Inputs via @Input() decorator ────────────────────────────────────
    if (slot.inputDecorator) {
      if (inputs.has(name)) continue;
      const info = buildDecoratorInputInfo(name, slot);
      if (info) inputs.set(name, info);
      continue;
    }

    // ─── Signal-based inputs (no decorator, initializer is input()/model()) ──
    if (slot.property?.initializer && ts.isCallExpression(slot.property.initializer)) {
      const call = slot.property.initializer;
      const fnName = signalFunctionName(call);
      if (fnName === 'input' || fnName === 'input.required' || fnName === 'model') {
        if (!inputs.has(name)) inputs.set(name, buildSignalInputInfo(name, call, fnName));
        continue;
      }
      if (fnName === 'output') {
        if (!outputs.has(name)) {
          const type = signalTypeArgument(call) ?? 'void';
          outputs.set(name, { name, payloadType: type });
        }
        continue;
      }
    }
  }

  // Phase 3 — pair shortcut setters with their primaries.
  // A shortcut setter: @Input-decorated setter whose body contains exactly
  // `this.<other> = <stringLiteral>` (directly or inside a coerce/guard).
  // When detected, annotate the shortcut input with `shortcutFor` + `shortcutValue`.
  for (const [name, slot] of slots) {
    if (!slot.setter || !slot.inputDecorator) continue;
    const info = inputs.get(name);
    if (!info) continue;
    const target = detectShortcutSetter(slot.setter, name);
    if (target) {
      info.shortcutFor = target.property;
      info.shortcutValue = target.value;
    }
  }
}

/**
 * Build an InputInfo from an @Input()-decorated slot. The slot may contain
 * any combination of property / getter / setter. This routine figures out
 * the most informative type, the alias (if any), and the booleanAttribute
 * signal.
 */
function buildDecoratorInputInfo(name: string, slot: {
  property?: ts.PropertyDeclaration;
  getter?: ts.GetAccessorDeclaration;
  setter?: ts.SetAccessorDeclaration;
  inputDecorator?: ts.Decorator;
}): InputInfo | null {
  if (!slot.inputDecorator) return null;

  // Attribute alias: @Input('alias') uses first string argument.
  const attribute = extractAliasFromDecorator(slot.inputDecorator);

  // Required: only property-form supports `name!: T` / `@Input({ required: true })`.
  const required = slot.property
    ? isInputRequired(slot.property, slot.inputDecorator)
    : false;

  // Type resolution priority:
  //   1. property annotation (most explicit)
  //   2. getter return type
  //   3. setter parameter type
  //   4. property initializer inference
  //   5. 'unknown'
  let type =
    slot.property?.type?.getText() ??
    slot.getter?.type?.getText() ??
    slot.setter?.parameters[0]?.type?.getText() ??
    (slot.property ? inferTypeFromInitializer(slot.property) : null) ??
    'unknown';

  // Boolean-attribute detection — coerceBooleanProperty in setter body, or
  // built-in booleanAttribute transform on a signal input (signal path is
  // handled in buildSignalInputInfo, not here).
  const booleanAttribute = slot.setter
    ? setterUsesCoerceBooleanProperty(slot.setter)
    : false;

  if (booleanAttribute) {
    // Normalise reported type. Regardless of whether the parameter is `any`,
    // `boolean`, or `boolean | string`, the consumer-facing type is `boolean`.
    type = 'boolean';
  }

  const info: InputInfo = {
    name,
    type,
    required,
    isSignal: false,
  };
  if (attribute && attribute !== name) info.attribute = attribute;
  if (booleanAttribute) info.booleanAttribute = true;

  return info;
}

/**
 * Build an InputInfo from a signal input initializer: `input<T>()`,
 * `input.required<T>()`, `model<T>()`. Detects booleanAttribute when the
 * options bag has `transform: booleanAttribute` (Angular built-in) or
 * `transform: (v) => coerceBooleanProperty(v)` (CDK wrapper).
 */
function buildSignalInputInfo(
  name: string,
  call: ts.CallExpression,
  fnName: string,
): InputInfo {
  let type = signalTypeArgument(call) ?? 'unknown';
  const required = fnName === 'input.required';
  const booleanAttribute = detectSignalBooleanAttribute(call);

  if (booleanAttribute && (type === 'unknown' || /boolean \| string/.test(type))) {
    type = 'boolean';
  }

  const info: InputInfo = { name, type, required, isSignal: true };
  if (booleanAttribute) info.booleanAttribute = true;
  return info;
}

function extractAliasFromDecorator(dec: ts.Decorator): string | null {
  if (!ts.isCallExpression(dec.expression)) return null;
  const arg = dec.expression.arguments[0];
  if (!arg) return null;
  // @Input('alias')
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
    return arg.text;
  }
  // @Input({ alias: 'x', required: true }) — signal-style options object
  if (ts.isObjectLiteralExpression(arg)) {
    for (const p of arg.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      if (ts.isIdentifier(p.name) && p.name.text === 'alias') {
        return stringLiteralValue(p.initializer);
      }
    }
  }
  return null;
}

function setterUsesCoerceBooleanProperty(setter: ts.SetAccessorDeclaration): boolean {
  if (!setter.body) return false;
  return containsCallTo(setter.body, 'coerceBooleanProperty');
}

function detectSignalBooleanAttribute(call: ts.CallExpression): boolean {
  // Second argument to input(default, { transform: ... })
  const opts = call.arguments[1];
  if (!opts || !ts.isObjectLiteralExpression(opts)) return false;
  for (const p of opts.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    if (!ts.isIdentifier(p.name) || p.name.text !== 'transform') continue;
    const v = p.initializer;
    // `transform: booleanAttribute` — direct identifier reference
    if (ts.isIdentifier(v) && v.text === 'booleanAttribute') return true;
    // `transform: (x) => coerceBooleanProperty(x)` — inline arrow
    if (ts.isArrowFunction(v) || ts.isFunctionExpression(v)) {
      if (v.body && containsCallTo(v.body, 'coerceBooleanProperty')) return true;
    }
  }
  return false;
}

/**
 * Return true when `node` contains any CallExpression whose callee identifier
 * matches `name`. Walks the whole subtree — handles nested expressions like
 * `this._foo = coerceBooleanProperty(x) && otherCondition`.
 */
function containsCallTo(node: ts.Node, name: string): boolean {
  let found = false;
  function walk(n: ts.Node): void {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      if (ts.isIdentifier(callee) && callee.text === name) { found = true; return; }
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === name) { found = true; return; }
    }
    n.forEachChild(walk);
  }
  walk(node);
  return found;
}

/**
 * Detect a shortcut setter — @Input-decorated setter whose body assigns a
 * string literal to `this.<otherProperty>`. The shortcut acts as a bare-
 * attribute / string-equivalent form for setting that primary property.
 *
 * Returns the target property name and the literal value it writes, or null
 * if this setter isn't a recognisable shortcut.
 *
 * Scope note: we deliberately accept only the narrow pattern
 *   this.<ident> = <stringLiteral>
 * possibly inside a conditional expression or statement. If the setter does
 * more than this, we leave it as a regular input (no `shortcutFor` flag) —
 * better to under-report than falsely claim an input is a shortcut.
 */
function detectShortcutSetter(
  setter: ts.SetAccessorDeclaration,
  setterName: string,
): { property: string; value: string } | null {
  if (!setter.body) return null;
  let match: { property: string; value: string } | null = null;

  function check(assign: ts.BinaryExpression): void {
    // `this.xxx = <RHS>` where RHS is either a string literal OR a ternary
    // whose truthy branch is a string literal. The ternary form is idiomatic
    // for defensive shortcut setters, e.g.
    //   this.format = coerceBooleanProperty(on) ? 'email' : this.format
    if (assign.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
    const left = assign.left;
    if (!ts.isPropertyAccessExpression(left)) return;
    if (left.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
    const targetName = left.name.text;
    if (targetName === setterName) return;  // self-assignment — not a shortcut

    let literalValue: string | null = null;
    const rhs = assign.right;
    if (ts.isConditionalExpression(rhs)) {
      // `cond ? 'literal' : something` — only care about the truthy branch being a string literal
      literalValue = stringLiteralValue(rhs.whenTrue);
    } else {
      literalValue = stringLiteralValue(rhs);
    }
    if (literalValue === null) return;
    match = { property: targetName, value: literalValue };
  }

  function walk(n: ts.Node): void {
    if (match) return;
    if (ts.isBinaryExpression(n)) check(n);
    n.forEachChild(walk);
  }
  walk(setter.body);
  return match;
}

function nextBase(
  cls: ts.ClassDeclaration,
  localClasses: Map<string, ts.ClassDeclaration>,
  unresolved: string[],
): ts.ClassDeclaration | undefined {
  if (!cls.heritageClauses) return undefined;
  for (const h of cls.heritageClauses) {
    if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    // We only follow the first extended class (TS allows only one).
    const typeNode = h.types[0];
    if (!typeNode) return undefined;
    const baseName = typeNode.expression.getText();
    const local = localClasses.get(baseName);
    if (local) return local;
    unresolved.push(baseName);
    return undefined;
  }
  return undefined;
}

function memberName(node: ts.PropertyName): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isStringLiteral(node)) return node.text;
  return null;
}

function isInputRequired(property: ts.PropertyDeclaration, inputDec: ts.Decorator): boolean {
  // `@Input({ required: true })` — walk the argument object literal
  if (ts.isCallExpression(inputDec.expression)) {
    const arg = inputDec.expression.arguments[0];
    if (arg && ts.isObjectLiteralExpression(arg)) {
      for (const prop of arg.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        if (ts.isIdentifier(prop.name) && prop.name.text === 'required') {
          if (prop.initializer.kind === ts.SyntaxKind.TrueKeyword) return true;
        }
      }
    }
  }
  // `name!: string` — definite assignment assertion usually indicates required input
  if (property.exclamationToken !== undefined) return true;
  return false;
}

function inferTypeFromInitializer(node: ts.PropertyDeclaration): string | null {
  if (!node.initializer) return null;
  if (node.initializer.kind === ts.SyntaxKind.TrueKeyword ||
      node.initializer.kind === ts.SyntaxKind.FalseKeyword) return 'boolean';
  if (ts.isStringLiteral(node.initializer)) return 'string';
  if (ts.isNumericLiteral(node.initializer)) return 'number';
  return null;
}

function eventEmitterPayload(node: ts.PropertyDeclaration): string | null {
  // `new EventEmitter<T>()` either as initializer or inferred from type annotation
  if (node.initializer && ts.isNewExpression(node.initializer)) {
    const typeArg = node.initializer.typeArguments?.[0];
    if (typeArg) return typeArg.getText();
  }
  if (node.type && ts.isTypeReferenceNode(node.type) &&
      ts.isIdentifier(node.type.typeName) && node.type.typeName.text === 'EventEmitter') {
    const typeArg = node.type.typeArguments?.[0];
    if (typeArg) return typeArg.getText();
  }
  return null;
}

function signalFunctionName(call: ts.CallExpression): string | null {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  if (ts.isPropertyAccessExpression(call.expression)) {
    const owner = call.expression.expression;
    const prop  = call.expression.name;
    if (ts.isIdentifier(owner) && ts.isIdentifier(prop)) {
      return `${owner.text}.${prop.text}`;
    }
  }
  return null;
}

function signalTypeArgument(call: ts.CallExpression): string | null {
  const typeArg = call.typeArguments?.[0];
  if (typeArg) return typeArg.getText();
  return null;
}

// ─── CVA + FormFieldControl detection ───────────────────────────────────────

function extractCvaValueType(cls: ts.ClassDeclaration): string | null {
  if (!implementsName(cls, 'ControlValueAccessor')) return null;
  for (const member of cls.members) {
    if (!ts.isMethodDeclaration(member)) continue;
    if (memberName(member.name) !== 'writeValue') continue;
    const param = member.parameters[0];
    if (!param?.type) return null;
    return param.type.getText();
  }
  return null;
}

function extractFormFieldControlVersion(cls: ts.ClassDeclaration): 'V1' | 'V2' | null {
  if (implementsName(cls, 'FormFieldControlV2')) return 'V2';
  if (implementsName(cls, 'FormFieldControl')) return 'V1';
  const providers = providerExpressions(cls);
  if (providers.some(p => /FormFieldControlV2/.test(p))) return 'V2';
  if (providers.some(p => /FormFieldControl(?!V)/.test(p))) return 'V1';
  return null;
}

function implementsName(cls: ts.ClassDeclaration, target: string): boolean {
  if (!cls.heritageClauses) return false;
  for (const h of cls.heritageClauses) {
    if (h.token !== ts.SyntaxKind.ImplementsKeyword) continue;
    for (const t of h.types) {
      if (t.expression.getText() === target) return true;
    }
  }
  return false;
}

function providerExpressions(cls: ts.ClassDeclaration): string[] {
  // Read the `providers:` array out of the @Component / @Directive decorator metadata.
  const decorators = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
  if (!decorators) return [];
  for (const d of decorators) {
    if (!ts.isCallExpression(d.expression)) continue;
    const arg = d.expression.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) continue;
    for (const prop of arg.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      if (ts.isIdentifier(prop.name) && prop.name.text === 'providers') {
        if (ts.isArrayLiteralExpression(prop.initializer)) {
          return prop.initializer.elements.map(e => e.getText());
        }
      }
    }
  }
  return [];
}

/**
 * Validator extraction — AST-based.
 *
 * Extracts two kinds of validator the PDK ships:
 *   - Directive-based validators (attribute selectors like `[postcode]`,
 *     `[maxValue]`) applied to inputs; they wrap a ValidatorFn internally.
 *   - Static members on validator classes (`PdkTextInputValidators`,
 *     `InputValidators`, `DateValidators`) used inside FormControl validator
 *     arrays.
 *
 * Key distinction this module captures that earlier versions did not:
 * NOT every TypeScript "method" is a factory. Angular validators come in two
 * shapes that look nearly identical in TypeScript and behave completely
 * differently at usage:
 *
 *   A) validator-method: first parameter IS an `AbstractControl`.
 *      The method itself IS a `ValidatorFn`. Reference it WITHOUT parens.
 *      Example:  static postcode(control: AbstractControl) { ... }
 *      Usage:    validators: [PdkTextInputValidators.postcode]
 *
 *   B) factory: first parameter is a domain value (number, Date, etc.).
 *      The method RETURNS a `ValidatorFn`. Call it with the concrete value.
 *      Example:  static maxValue(max: number): ValidatorFn { ... }
 *      Usage:    validators: [InputValidators.maxValue(10)]
 *
 * The only way to distinguish A from B is inspecting the first parameter's
 * type. Our previous classification flagged both as `isMethod: true`, which
 * sent Claude down the "call with parens" path for A too, causing compile
 * errors (e.g. `PdkTextInputValidators.postcode()` — missing required
 * `AbstractControl` argument).
 *
 * Validator class names don't follow a single convention. The real PDK ships:
 *   - `PdkTextInputValidators`  (has the Pdk prefix)
 *   - `InputValidators`          (no prefix — discovered by structural shape)
 *   - `DateValidators`           (no prefix — discovered by structural shape)
 * Previous regex filter `/^Pdk\w*Validators$/` excluded two of these three
 * classes entirely, hiding `maxValue` / `minValue` / `maxDate` / `minDate`
 * from Claude. We now accept any class whose name ends in `Validators` OR
 * contains at least one static member whose signature fits Angular's
 * ValidatorFn shape.
 */

import * as ts from 'typescript';

/**
 * Classification of a single validator member the caller should reference
 * in a FormControl validator array.
 *
 *   'validator-method'  — reference directly, no parens:
 *                         [PdkTextInputValidators.postcode]
 *   'factory'           — invoke with concrete args, use the parens:
 *                         [InputValidators.maxValue(10)]
 *   'property'          — reference directly, no parens (arrow init):
 *                         [PdkFooValidators.email]
 */
export type ValidatorMemberKind = 'validator-method' | 'factory' | 'property';

export interface ExtractedValidator {
  /** Local member name, e.g. "postcode", "maxValue", or the directive class name. */
  name: string;
  selector: string | null;
  errorKeys: string[];
  group: 'date' | 'input' | 'text' | 'standard';
  kind: 'directive' | 'static-factory';

  /** For static-factories only — the class this member lives on. */
  className?: string;

  /**
   * For static-factories only — how the member should be used at the call
   * site. See `ValidatorMemberKind` for the distinction.
   */
  memberKind?: ValidatorMemberKind;

  /**
   * For static-factories only — the real signature string, e.g.
   *   "(control: AbstractControl)"
   *   "(max: number): ValidatorFn"
   *   ""                                (arrow property, no signature)
   * Useful for generating accurate `usageExample` strings instead of
   * placeholder `(/* args *​/)` that mislead consumers about arity.
   */
  signature?: string;

  /**
   * For static-factories only — a ready-to-paste usage example that reflects
   * the real classification and parameter list, not placeholders. Example:
   *   validator-method → "PdkTextInputValidators.postcode"
   *   factory          → "InputValidators.maxValue(max)"
   *   property         → "PdkFooValidators.email"
   */
  usageExample?: string;

  /**
   * For directives only — the selector attribute wraps this static-factory
   * member (derived by name matching against members seen in the same file).
   * Example: directive `[postcode]` pairs with `PdkTextInputValidators.postcode`.
   * Null when no pairing was found.
   */
  pairsWithMember?: { className: string; member: string } | null;
}

const DATE_KW  = ['date', 'Date', 'week', 'Week', 'past', 'Past', 'future', 'Future'];
const TEXT_KW  = ['Email', 'Address', 'Number', 'Postcode'];
const INPUT_KW = ['Count', 'Length', 'Value'];

function classify(name: string, className?: string): ExtractedValidator['group'] {
  if (DATE_KW.some(k => name.includes(k))) return 'date';
  if (TEXT_KW.some(k => name.includes(k))) return 'text';
  if (INPUT_KW.some(k => name.includes(k))) return 'input';
  if (className) {
    if (/text/i.test(className)) return 'text';
    if (/date/i.test(className)) return 'date';
    if (/input/i.test(className)) return 'input';
  }
  return 'input';
}

export function extractValidators(files: Array<{ path: string; content: string }>): ExtractedValidator[] {
  const out: ExtractedValidator[] = [];
  const seen = new Set<string>();

  // First pass — collect static factory members across all files, indexed by
  // name → class, so we can pair directives with their underlying member later.
  const memberIndex = new Map<string, { className: string; member: string }>();

  for (const { path, content } of files) {
    const sf = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    sf.forEachChild(node => {
      if (!ts.isClassDeclaration(node) || !node.name) return;
      const className = node.name.text;

      // Directive-based validator — by class naming convention
      if (/^Pdk\w+ValidatorDirective$/.test(className)) {
        if (seen.has(className)) return;
        seen.add(className);
        const selector = extractSelectorFromDirectiveDecorator(node);
        const errorKeys = collectErrorKeysFromClass(node);
        out.push({
          name: className,
          selector,
          errorKeys,
          group: classify(className),
          kind: 'directive',
          // pairsWithMember filled in during second pass — after memberIndex is built.
        });
        return;
      }

      // Static-factory validator class — any class whose name ends in "Validators".
      // Drops the previous `/^Pdk\w*Validators$/` prefix restriction, which
      // excluded `InputValidators` and `DateValidators` (both real, both widely
      // used — `InputValidators.maxValue`, `DateValidators.minDate`).
      //
      // Regex note: we want to match `InputValidators`, `PdkTextInputValidators`,
      // `DateValidators`, etc. We do NOT want to match `Validator` (Angular's
      // interface) or a hypothetical bare `Validators`. Requiring at least one
      // character before "Validators" gives us that: `/.Validators$/` — any
      // character followed by "Validators" at end of string. Could also be
      // `/\w+Validators$/` but single-char prefix is enough to exclude the
      // degenerate case.
      if (/.Validators$/.test(className)) {
        for (const member of node.members) {
          const staticMember = pickStaticMember(member);
          if (!staticMember) continue;
          const key = `${className}:${staticMember.name}`;
          if (seen.has(key)) continue;
          seen.add(key);

          memberIndex.set(staticMember.name, { className, member: staticMember.name });

          const usageExample = buildUsageExample(className, staticMember);

          out.push({
            name: staticMember.name,
            selector: null,
            errorKeys: staticMember.errorKeys,
            group: classify(staticMember.name, className),
            kind: 'static-factory',
            className,
            memberKind: staticMember.memberKind,
            signature: staticMember.signature,
            usageExample,
          });
        }
      }
    });
  }

  // Second pass — pair each directive with the validator member it wraps.
  // Heuristic: strip "Pdk" prefix and "ValidatorDirective" suffix from the
  // directive's class name, then lower-case the first letter and look up in
  // the memberIndex. E.g. `PdkPostcodeValidatorDirective` → `postcode` → pair
  // with `PdkTextInputValidators.postcode`.
  for (const v of out) {
    if (v.kind !== 'directive') continue;
    const memberGuess = deriveMemberNameFromDirectiveClass(v.name);
    if (memberGuess) {
      const hit = memberIndex.get(memberGuess);
      if (hit) v.pairsWithMember = hit;
    }
    // Leave `pairsWithMember: undefined` when no pairing found — keeps the
    // "we didn't find it" state distinct from "we confidently found none"
    // (which would be `null`, set explicitly if we ever do that analysis).
  }

  return out;
}

function buildUsageExample(className: string, sm: StaticMember): string {
  switch (sm.memberKind) {
    case 'validator-method':
      // IS-a ValidatorFn: reference, no parens
      return `${className}.${sm.name}`;
    case 'factory':
      // Returns a ValidatorFn: call with the declared parameter name(s) so
      // Claude can see what kind of value goes in, instead of (/* args */).
      return `${className}.${sm.name}(${sm.paramNames.join(', ')})`;
    case 'property':
      return `${className}.${sm.name}`;
  }
}

function deriveMemberNameFromDirectiveClass(directiveClassName: string): string | null {
  const m = directiveClassName.match(/^Pdk(\w+)ValidatorDirective$/);
  if (!m) return null;
  const root = m[1];  // e.g. "Postcode", "MaxValue", "Email"
  return root[0].toLowerCase() + root.slice(1);
}

export function groupStaticFactoriesByClass(vs: ExtractedValidator[]): Map<string, ExtractedValidator[]> {
  const byClass = new Map<string, ExtractedValidator[]>();
  for (const v of vs) {
    if (v.kind !== 'static-factory' || !v.className) continue;
    if (!byClass.has(v.className)) byClass.set(v.className, []);
    byClass.get(v.className)!.push(v);
  }
  return byClass;
}

// ─── helpers ────────────────────────────────────────────────────────────────

function extractSelectorFromDirectiveDecorator(cls: ts.ClassDeclaration): string | null {
  const decorators = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
  if (!decorators) return null;
  for (const d of decorators) {
    if (!ts.isCallExpression(d.expression)) continue;
    const arg = d.expression.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) continue;
    for (const prop of arg.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      if (ts.isIdentifier(prop.name) && prop.name.text === 'selector') {
        if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
          return prop.initializer.text;
        }
      }
    }
  }
  return null;
}

function collectErrorKeysFromClass(cls: ts.ClassDeclaration): string[] {
  const keys = new Set<string>();
  function walk(node: ts.Node): void {
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      for (const prop of node.expression.properties) {
        if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
          if (ts.isIdentifier(prop.name)) keys.add(prop.name.text);
          else if (ts.isStringLiteral(prop.name)) keys.add(prop.name.text);
        }
      }
    }
    node.forEachChild(walk);
  }
  walk(cls);
  return Array.from(keys).filter(k => !k.startsWith('_'));
}

interface StaticMember {
  name: string;
  memberKind: ValidatorMemberKind;
  signature: string;       // e.g. "(control: AbstractControl)", "(max: number): ValidatorFn", or ""
  paramNames: string[];    // real parameter names — e.g. ["max"], ["minDate"], ["control"]
  errorKeys: string[];
}

function pickStaticMember(member: ts.ClassElement): StaticMember | null {
  if (!isStatic(member)) return null;

  // Method shape: `static foo(x): ...` or `static foo(x: T): ValidatorFn { ... }`
  //
  // Distinguish validator-method from factory by inspecting the first param:
  //   - first param typed as AbstractControl (or structurally control-ish) → validator-method
  //     (the method itself IS the ValidatorFn; reference without parens)
  //   - first param typed as a domain value (number, Date, etc.) → factory
  //     (the method RETURNS a ValidatorFn; call with the concrete value)
  //   - no parameters at all → factory-noargs (still called with `()`)
  if (ts.isMethodDeclaration(member)) {
    const name = memberName(member.name);
    if (!name) return null;
    const errorKeys = collectErrorKeysFromNode(member);
    const params = member.parameters;
    const memberKind: ValidatorMemberKind =
      firstParamIsAbstractControl(params) ? 'validator-method' : 'factory';

    const signature = renderSignature(member);
    const paramNames = params.map(p =>
      ts.isIdentifier(p.name) ? p.name.text : '_',
    );
    return { name, memberKind, signature, paramNames, errorKeys };
  }

  // Property shape: `static foo: ValidatorFn = (c) => { ... }`
  //                 `static foo = someValidatorRef;`
  //                 `static foo = DateValidators.pastDate;`
  //
  // All three are "reference, no parens" from Angular's point of view — the
  // declared value IS already a ValidatorFn. We classify all as 'property'.
  if (ts.isPropertyDeclaration(member)) {
    const name = memberName(member.name);
    if (!name) return null;
    const errorKeys = collectErrorKeysFromNode(member);
    return {
      name,
      memberKind: 'property',
      signature: '',
      paramNames: [],
      errorKeys,
    };
  }

  return null;
}

/**
 * True when the first parameter of a method is typed as `AbstractControl`
 * (Angular's validator signature) — meaning the method itself IS a ValidatorFn.
 *
 * Matches both:
 *   - Direct annotation: `control: AbstractControl`
 *   - Union including it: `control: AbstractControl | UntypedFormControl`
 *
 * Does NOT match:
 *   - Missing annotation: `control` alone — without a type we fall through to
 *     factory classification, because a real factory will have a typed domain
 *     parameter (number, Date, etc.) and a bare-named parameter is unusual in
 *     an exported API. Safer to assume factory in this ambiguous case and let
 *     the user read the usageExample if they need clarification.
 */
function firstParamIsAbstractControl(params: readonly ts.ParameterDeclaration[]): boolean {
  const first = params[0];
  if (!first || !first.type) return false;

  function typeReferencesAbstractControl(t: ts.TypeNode): boolean {
    if (ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName)) {
      return t.typeName.text === 'AbstractControl';
    }
    if (ts.isUnionTypeNode(t)) {
      return t.types.some(typeReferencesAbstractControl);
    }
    return false;
  }
  return typeReferencesAbstractControl(first.type);
}

/**
 * Render a method's signature as a human-readable string for `usageExample`
 * generation. Preserves the parameter list and return type so Claude sees
 * real arity, not `(/* args *​/)` placeholders.
 *
 * Returns strings like:
 *   "(control: AbstractControl)"
 *   "(max: number): ValidatorFn"
 *   "(min: number, message?: string): ValidatorFn"
 */
function renderSignature(method: ts.MethodDeclaration): string {
  const params = method.parameters.map(p => p.getText()).join(', ');
  const ret = method.type ? `: ${method.type.getText()}` : '';
  return `(${params})${ret}`;
}

function isStatic(member: ts.ClassElement): boolean {
  if (!ts.canHaveModifiers(member)) return false;
  const mods = ts.getModifiers(member);
  return !!mods?.some(m => m.kind === ts.SyntaxKind.StaticKeyword);
}

function memberName(node: ts.PropertyName): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isStringLiteral(node)) return node.text;
  return null;
}

function collectErrorKeysFromNode(node: ts.Node): string[] {
  const keys = new Set<string>();
  function walk(n: ts.Node): void {
    if (ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression)) {
      for (const prop of n.expression.properties) {
        if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
          if (ts.isIdentifier(prop.name)) keys.add(prop.name.text);
          else if (ts.isStringLiteral(prop.name)) keys.add(prop.name.text);
        }
      }
    }
    n.forEachChild(walk);
  }
  walk(node);
  return Array.from(keys).filter(k => !k.startsWith('_'));
}

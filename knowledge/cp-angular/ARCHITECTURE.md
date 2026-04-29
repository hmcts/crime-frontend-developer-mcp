# CP Angular — Architecture

**What this file decides:** the structural split between containers and presentation components, what belongs in each, and the file/class naming conventions that enforce the split. Read this before creating any component, container, or pipe.

## The split

Every CP Angular feature separates into two component kinds:

| Kind | Owns | Does NOT |
|---|---|---|
| **Container** | data, stores, services, HTTP, routing logic, form building | hold native HTML beyond the shell, render UI directly |
| **Presentation** | UI rendering, native HTML, DOM structure, emitting events back up | inject stores, fetch data, touch global state |

A container without a matching presentation component is permitted only when the container's template is pure shell (see `ContainerTemplateMustBeShell` below). The moment native HTML enters the picture, it moves to a presentation component.

---

## Rule: ContainerTemplateMustBeShell

**A container template contains ONLY:**
- Child component/directive selectors (custom like `<prefix-defendant-form>` where `prefix` is the project's prefix from `angular.json`, or PDK like `<pdk-grid>`, `<pdk-error-summary>`)
- `<router-outlet>` / `<ng-content>`
- A single `<h1>` page title
- `<pdk-error-summary>` wired to a form's `(errors)` output
- Control flow blocks (`@if`, `@for`, `@switch`, `@let`) — where every branch contains only the above

**Nothing else.** No `<div>`, no `<form>`, no `<input>`, no `<section>`, no wrapping native HTML of any kind. If the container needs structural layout, use `<pdk-grid>` and PDK layout components.

### Correct

```html
<pdk-grid container>
  <pdk-grid two-thirds>
    <h1 pdk-typography="heading-large">Defendant details</h1>
    <pdk-error-summary [errors]="formErrors"></pdk-error-summary>
    <cpp-defendant-form
      [form]="form"
      (formSubmit)="onSubmit()"
      (errors)="formErrors = $event">
    </cpp-defendant-form>
  </pdk-grid>
</pdk-grid>
```

### Violation — fix before continuing

```html
<!-- Native <form>, <input>, <pdk-form-field> in a CONTAINER template -->
<form [formGroup]="form" pdk-form (validSubmit)="onSubmit()">
  <pdk-form-field label="Full name">
    <input pdk-input pdk-text-input formControlName="fullName" />
  </pdk-form-field>
</form>
```

Extract the `<form>` and its contents into a presentation component (the `cpp-defendant-form` selector in the example above shows what this looks like — substitute the project's prefix from `angular.json`). The container passes the FormGroup in as an input and consumes `(formSubmit)` / `(errors)` as outputs.

There is no silent exception. Every native HTML element in a container template must have been explicitly declared by the developer in the Gate 1 Q4 answer. An unexpected native element is a violation — flag it and refactor.

---

## Rule: DumbComponentsArePresentationOnly

**Every presentation component MUST:**
- Declare `changeDetection: ChangeDetectionStrategy.OnPush`
- Receive data via `input()` signal inputs — see `SIGNALS.md`
- Emit events via `output()` signal outputs — see `SIGNALS.md`
- Use `readonly` on every input and output declaration

**Every presentation component MUST NOT:**
- Inject stores (`NgRx Store`, `Signal Store`)
- Inject services for data fetching
- Perform HTTP requests
- Access global state directly
- Contain business logic beyond simple presentation transforms

If a presentation component seems to need any of the above, stop. The logic belongs in the container. The presentation component receives the result as an input.

---

## Rule: StandaloneIsDefaultInModernAngular

In Angular 14+ (which all CP projects are on), components, directives, and pipes are standalone by default. **Do NOT specify `standalone: true`** in a component decorator, a directive decorator, or anywhere else — it is redundant noise that violates linting in newer Angular versions.

```ts
// ❌ Redundant
@Component({ standalone: true, imports: [...], ... })

// ✅ Correct
@Component({ imports: [...], ... })
```

---

## Rule: NoSpreadInStandaloneComponentImports

In a standalone component's `imports: [...]` array, **NEVER use the spread operator on PDK const-arrays**. Angular flattens nested arrays in standalone-component imports automatically, so the spread is unnecessary boilerplate.

```ts
// ✅ Correct — standalone component
@Component({
  imports: [PdkForm, PdkButton, PdkGrid, ReactiveFormsModule],
})

// ❌ Wrong — spread in standalone component imports
@Component({
  imports: [...PdkForm, ...PdkButton, ...PdkGrid, ReactiveFormsModule],
})
```

**The legitimate exception — NgModule.imports.** If you encounter legacy NgModule-based code (rare in modern CP apps), `NgModule.imports` does require the spread:

```ts
// Legacy NgModule code — spread IS required here
@NgModule({
  imports: [...PdkForm, ...PdkButton, CommonModule],
})
```

The MCP `pdk_feature_context` / `pdk_get_component` response includes a `usageExample` field on `importAs` that carries the literal correct form for both contexts — refer to it.

---

## Rule: ContainerComponentCreationWorkflow

When creating a container, after Gate 1 completes (see `GATES.md`), follow this workflow in order:

1. **Verify naming** — file ends in `.container.ts`, class ends in `Container`, file lives in `feature/containers/`. No exceptions.
2. **Apply the dependency wiring** from Gate 1 Q2's answer:
   - NgRx Store → see `NGRX-STORE.md`
   - Signal Store → see `SIGNAL-STORE.md`
   - Services → inject with `inject()`, see below
3. **Apply the routing** from Gate 1 Q3's answer — see `ROUTING.md`.
4. **For each extracted presentation component** from Gate 1 Q4/Q5 — create it before returning to the container, applying the presentation component sub-gate for each.

   **Auto-route forms to `cp-form-builder`.** If a planned presentation component will contain a `<form pdk-form>` element (i.e. it IS a form, not just a component with text inputs), that component MUST be built by the `cp-form-builder` subagent. Spawn the agent automatically via the `Task` tool — do not write the form template yourself, do not ask the developer for permission. The agent owns the form presentation component end-to-end (template, validators, error wiring, imports). Continue container, store, and routing work on the main thread in parallel.

   The structural trigger is `<form pdk-form>` — a literal element in the planned template. A search filter with one text input is NOT a form. A multi-field component with `<form pdk-form>`, validators, and an error summary IS.

   **MUST include `HOST_CONTEXT: CONTAINER` in the spawn prompt.** Because Step 4 fires inside the container workflow, the form's host context is always CONTAINER from this entry point. Place the marker on its own line near the top of the spawn prompt, before the developer's spec. The agent reads this marker to decide which error-handling pattern to produce. Without the marker the agent defaults to CONTAINER but warns — adding it explicitly avoids the warning. Example spawn prompt:

   ```
   Build a [feature] form presentation component.

   HOST_CONTEXT: CONTAINER

   [developer's spec — fields, validators, layout, etc.]
   ```

5. **Write the container template** — shell only, per `ContainerTemplateMustBeShell`.
6. **Run the post-implementation review** from `GATES.md`.

---

## Service injection in containers

```ts
readonly store = inject(FeatureStore);
readonly service = inject(FeatureService);
```

Always use `inject()` — never constructor injection in modern Angular.

---

## Rule: UsePurePipesForTemplateTransformations

If a method is called ONLY from the template, it MUST be a pure pipe — not a component method.

### When to create a pipe

- Method is used only in a template: `{{ id | getData }}` instead of `{{ getData(id) }}`
- Method retrieves an item from an array/object
- Method transforms data for display
- Method filters or finds by some criterion

### When to keep as a method

- Method is called from TypeScript (event handlers, `computed()`, `effect()`)
- Method has side effects
- Method is invoked in a component's constructor or lifecycle

### Example

```ts
// ❌ Method called only in template
// Template: @if (getJudiciary(itenary.judiciaryId); as j) { ... }
getJudiciary(id: string): JudicialMember | undefined {
  return this.judiciaries().find(j => j.id === id);
}

// ✅ Pure pipe
@Pipe({ name: 'judiciaryById' })
export class JudiciaryByIdPipe implements PipeTransform {
  transform(judiciaries: JudicialMember[] | null | undefined, id: string) {
    if (!judiciaries || !id) return undefined;
    return judiciaries.find(j => j.id === id);
  }
}
// Template: @if (judiciaries() | judiciaryById:itenary.judiciaryId; as j) { ... }
```

### Pipe naming

- Descriptive, action-oriented: `judiciaryById`, `formatDate`, `specialismFormat`
- NEVER prefix with `get` — a pipe transforms, it does not "get"

### Providing injected pipes

Before adding a pipe to a component's `providers`, check the injection hierarchy:

1. Root — `providedIn: 'root'`
2. Route level — parent route's `providers` array
3. Parent component's `providers`
4. Only if not found at any level above — add to the current component's `providers`

Duplicating a pipe in a component's providers when it already exists higher up creates a new instance and is wasteful. See `ROUTING.md` for the fuller `DoNotAssumeRouteScopedProviders` rule.

---

## Naming conventions

| Type | File | Class | Location |
|---|---|---|---|
| Container | `*.container.ts` | `*Container` | `feature/containers/` |
| Presentation component | `*.component.ts` | `*Component` | `feature/components/` |
| Service | `*.service.ts` | `*Service` | `feature/services/` |
| Signal Store | `*.store.ts` | `*Store` | project-specific path — ask if unclear |
| Signal Store feature | `with-*.feature.ts` | `with*()` function | project-specific path |
| Guard | `*.guard.ts` | functional `*Guard` const | `feature/guards/` |
| Pipe | `*.pipe.ts` | `*Pipe` | `feature/pipes/` |
| Component selector | `prefix-feature-component` (kebab) — see "Selector prefix" below | n/a | inside the `@Component({ selector })` |

File names use kebab-case. Class names use PascalCase. No exceptions.

### Selector prefix — read it from `angular.json`

The first segment of every component selector — the word `prefix` in the row above — is the value of the `prefix` field in `angular.json`. Read it once at the start of any component-creation task; substitute it into every selector you generate. Never assume `app-` (the Angular CLI default), since most real projects override it.

How substitution works:

- If `angular.json` reports `"prefix": "cpp"`, then a defendant-form component's selector is `cpp-defendant-form`, and a witness-register table is `cpp-witness-register-table`.
- If `angular.json` reports `"prefix": "myorg-frontend"`, the same components become `myorg-frontend-defendant-form` and `myorg-frontend-witness-register-table`.

Code blocks throughout this document use `cpp` as the prefix in worked examples — that is just the substitution value chosen for illustration. If your project's `angular.json` reports a different value, substitute it everywhere you see `cpp-` in those examples.

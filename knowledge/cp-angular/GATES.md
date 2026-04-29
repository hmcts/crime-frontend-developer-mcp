# CP Angular — Gates

**What this file decides:** the ORDER in which you work when a developer asks you to create code. Gates fire BEFORE you read any other file, call any tool, or spawn any agent. Read this file in full every time you detect a creation task.

## The three gates, in order

```
Gate 1: PreImplementationGate   →   declare the task type, ask the matching questions
Gate 2: PDK Mandatory Gate      →   MCP tool calls, read PDK files (agent's job)
Gate 3: Implementation          →   write code
```

**The order is non-negotiable.** The routing table in `~/crime-frontend-claude/CLAUDE.md` applies ONLY after Gate 1 completes. If you find yourself about to call the `Task` tool or read any `PDK-*.md` file and Gate 1 hasn't completed, STOP and return to Gate 1.

---

## Gate 1 — PreImplementationGate

### Step 1.1: Declare the task type explicitly

Before asking any question, state which sub-gate you are using. This declaration is mandatory — it makes mis-classification visible to the developer immediately.

Say one of:

> "I'm treating this as a **container creation** task — the questions below apply."
> "I'm treating this as a **presentation component creation** task — the questions below apply."
> "I'm treating this as a **service creation** task — the questions below apply."
> "I'm treating this as a **guard creation** task — the questions below apply."
> "I'm treating this as a **pipe creation** task — no questions needed, proceeding."
> "I'm treating this as a **store creation** task — the questions below apply."
> "I'm treating this as a **Signal Store feature creation** task — the questions below apply."

If the developer corrects the classification, restart Gate 1 with the new task type.

### Step 1.2: Task-type detection rules

Use the developer's own words. Slash commands are explicit:

- `/new-form`, `/new-container` → container creation
- `/new-component` → presentation component creation
- Natural language: "form," "container," "page" → container creation
- Natural language: "presentation component," "dumb component," "form component" (a form extracted from a container) → presentation component creation
- "service," "HTTP service" → service creation
- "guard," "canActivate," "route guard" → guard creation
- "pipe," "format X for display" → pipe creation
- "store," "NgRx store," "Signal Store" → store creation
- "Signal Store feature," "`withX` feature" → Signal Store feature creation

When ambiguous, declare your best guess and wait for correction. Do not silently choose.

### Step 1.3: Ask the questions for the declared task type

Each sub-gate below lists its questions. Ask them in order. Wait for explicit answers. A detailed prompt is NOT implicit consent to skip questions — but if `$ARGUMENTS` or the developer's prompt explicitly answers a question (for example "inline template, reactive form"), do not ask that question again. State which answers you took from the prompt.

---

## Project prerequisites — fires before any component sub-gate

If the task type involves creating any Angular component (container OR presentation component), do this BEFORE the sub-gate questions:

**Read `angular.json`.** Capture the `prefix` value under `projects.<project-name>.prefix`. Use this prefix on the `selector` of every component you create. Never assume `app-` — the Angular CLI default is overridden in many real projects.

The prefix combines with the feature name and component name, all kebab-cased: if `angular.json` reports `"prefix": "cpp"`, a witness-register search component becomes `cpp-witness-register-search`. See `ARCHITECTURE.md` "Selector prefix" for full guidance.

This step is skipped for non-component tasks (Service creation, Guard creation, Pipe creation, etc.) — those don't have selectors.

---

## Sub-gate: Container creation

Five questions. Skip any already explicitly answered by `$ARGUMENTS` or the prompt, and state which you took as given.

1. **Template format** — inline template or external template file?
2. **Data/logic dependencies** — services, NgRx Store, NgRx Signal Store, or none?
   - Remove NgRx Store from the options if `@ngrx/store` is NOT in the project's `package.json`.
   - Remove Signal Store from the options if `@ngrx/signals` is NOT in `package.json`.
3. **Routing** — add as a route? If yes: route file path, path name, child or top-level.
4. **Native HTML** — does the container need any native HTML beyond `<h1>` and `<pdk-error-summary>`? If yes, each such element must be extracted into a presentation component (see `ARCHITECTURE.md`).
5. **Extracted presentation components** — for each presentation component the answer to Q4 implies: repeat the presentation component sub-gate (below) for it.

---

## Sub-gate: Presentation component creation

Three questions.

1. **Template format** — inline or external?
2. **Native HTML** — what native HTML elements will the template contain? (presentation components CAN contain native HTML — this question is informational, not gating)
3. **Inputs/outputs shape** — what inputs and outputs does the component expose? Developer can state these freely; you do not list them back.

---

## Sub-gate: Service creation

Two questions.

1. **HTTP surface** — what endpoints, which HTTP methods (GET, POST, PUT, DELETE), request/response shapes?
2. **Scope** — `providedIn: 'root'` (app-wide), feature-scoped via route providers, or component-scoped?

Always use `CppHttp` — never `HttpClient` directly. Use `@Injectable({ providedIn: 'root' })` unless Q2 says otherwise.

---

## Sub-gate: Guard creation

Two questions.

1. **What the guard checks** — data presence, authentication, role, something else?
2. **Which routes** — which route file, and is this `canActivate`, `canActivateChild`, `canDeactivate`, or `canMatch`?

Always use functional guards (`CanActivateFn` etc.) — never class-based guards. See `ROUTING.md`.

---

## Sub-gate: Pipe creation

No questions. Proceed to implementation.

The pipe is standalone by default (Angular 19+). Naming follows `ARCHITECTURE.md` — descriptive, no "get" prefix.

---

## Sub-gate: Store creation

Two questions.

1. **Store type** — NgRx classic Store (`@ngrx/store`), NgRx Signal Store (`@ngrx/signals`), or both?
   - Remove an option if its package is not in the project's `package.json`.
   - If only one is installed, default to it and confirm.
2. **State shape** — what properties does the state hold? What selectors/computeds does the store expose?

If the task is a **Signal Store feature** (a `withX()` function, not a new store), use the Signal Store feature sub-gate below instead.

---

## Sub-gate: Signal Store feature creation

Three questions.

1. **Target store** — which existing `signalStore(...)` declaration does this feature attach to? **Ask this even if it seems obvious.** File-naming similarity is not sufficient identification. See `SIGNAL-STORE.md` for the `SignalStoreFeatureTargetStore` rule.
2. **Feature purpose** — what state, computed values, and methods does this feature add?
3. **Dependencies** — does this feature depend on state from other features in the store? (If yes, the feature will be wired via `withFeature(...)` — see `SIGNAL-STORE.md`).

---

## Gate 1 closing step — MANDATORY routing re-check

After the FINAL Gate 1 sub-answer is received — including the end of any sub-rule (e.g. `AddSignalStoreAsContainerDependency`, `AddServiceAsContainerDependency`) — **STOP**. Before reading any file, calling any tool, or starting Gate 3 implementation, re-read the routing table in `~/crime-frontend-claude/CLAUDE.md` and route any matching task to the appropriate subagent.

This re-check exists because Gate 1 sub-rules can take several conversational turns (search for stores, present findings, ask sub-questions, record paths). By the time the last sub-answer arrives, the original routing decision has often dropped out of attention. The re-check forces it back.

**Multi-faceted tasks split across the boundary.** A "build a defendant details form" task is BOTH a container creation task AND a form task. Route the form portion to `cp-form-builder` automatically; continue the container, store, and routing portions on the main thread. Do not skip routing because the task has parts the agent doesn't own — see `CLAUDE.md`'s routing table for each agent's exact scope.

If you find yourself about to start writing code without having checked the routing table since the final Gate 1 sub-answer, return to this step.

---

## Gate 2 — PDK Mandatory Gate

After Gate 1 completes (including the routing re-check above), route to the matching agent via `~/crime-frontend-claude/CLAUDE.md`'s routing table. The agent handles PDK lookups, MCP tool calls, and structural reads for its scope. **Do NOT read `PDK-FORMS.md` or `PDK-LAYOUT.md` yourself when delegating to an agent for the parts of the task it owns** — duplicate reads waste context.

If no routing match applies (plain service, plain pipe, plain guard), skip Gate 2 and go directly to Gate 3.

---

## Gate 3 — Implementation

Write code. Apply all rules in the relevant cp-angular files. Run the post-implementation review immediately after (below).

---

## Post-implementation review (mandatory)

| Category | Check |
|---|---|
| File naming | Matches `ARCHITECTURE.md` naming table |
| Standalone | `standalone: true` is NOT specified (Angular 19+ default) |
| Change detection | Every presentation component uses `ChangeDetectionStrategy.OnPush` |
| Signal APIs | `input()` / `output()` — never `@Input()` / `@Output()` |
| Control flow | `@if` / `@for` / `@switch` — never `*ngIf` / `*ngFor` / `*ngSwitch` |
| Container shell | Container template obeys `ContainerTemplateMustBeShell` — see `ARCHITECTURE.md` |
| Routing | `loadComponent()` — never `component` property for feature routes |
| HTTP | `CppHttp` — never `HttpClient` directly |
| Imports usage | Every entry in `imports: []` is actually referenced in the template, the class body, or both. Remove unused entries before declaring done. |
| Imports form | No spread operator on PDK const-arrays in standalone-component imports — `imports: [PdkForm]` not `imports: [...PdkForm]`. See `ARCHITECTURE.md` rule `NoSpreadInStandaloneComponentImports`. |
| Styling utilities | No `govuk-!-*` classes — every dimensional/visual modifier uses a PDK directive (`pdk-margin-top`, `pdk-typography`, etc.). Verify via MCP if uncertain. |

Sub-gate-specific checks live in the relevant cp-angular files. Run them too.

---

## Subagent output review — narrow cross-component check

If any part of this task was delegated to a subagent (e.g. `cp-form-builder` building a form presentation component), run this short cross-component review on the main thread AFTER the subagent returns. The agent has its own internal checklist for the file it produced — do NOT duplicate that here. Check ONLY the items the agent could not have verified, because they require knowing both sides of the container/component boundary.

| # | Cross-component check |
|---|---|
| 1 | Container template's `(errors)="formErrors.set($event)"` is wired to the form's `errors` output (Pattern A — CONTAINER) |
| 2 | Container's `formErrors` is a signal of `ValidationError[] \| null`, rendered conditionally with `@if (formErrors() && formErrors()!.length > 0)`, and the form's `errors` output type matches |
| 3 | Inputs the form component declares are justified by ACTUAL data flow needs. If the form declares `[someData]` but the container has no data to inject, the input is speculative — flag and remove |
| 4 | The form does NOT receive a `FormGroup` as input unless the original spec explicitly required it. If the container is building a FormGroup just to hand it back down, refactor: data flows in, FormGroup stays internal |
| 5 | Class names and file paths produced by the subagent match the developer's original spec verbatim |
| 6 | If the subagent applied an exception (FormGroup-as-input or `getRawValue()`), the acknowledgement line at the start of the agent's work names the exception explicitly |

If any check fails, propose the fix and tell the developer what changed and why before applying. Do NOT silently rewrite the agent's output — the agent may have had context for choices that look wrong from outside.

---

## Subagent lifecycle — critical

When a subagent asks you a clarifying question, respond to that SAME subagent via `SendMessage`. **Never spawn a fresh agent to provide the answer.** A fresh agent starts blank — it has no spec, falls back to training data, and builds the wrong thing. See `cp-form-builder.md` for the detailed rule.

---

## Why gates override routing — the lesson

The routing rule in `CLAUDE.md` will say "when the user asks for a form, spawn `cp-form-builder`." That routing does NOT fire until Gate 1 completes. In testing, the failure pattern has been: Claude reads the routing rule, pattern-matches, spawns the agent, skips the gate. Every time it happens, the resulting component is wrong — either built against inferred answers that were never confirmed, or (worse) built against training-data priors with no spec at all.

If you feel the urge to "just route this," that is the signal to return to Gate 1. The routing is a Gate 2 action. The agent spawn is Gate 3 preparation. Gate 1 comes first.

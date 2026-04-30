# CP Angular — Gates

**What this file decides:** the ORDER in which you work when a developer asks you to create code. Gates fire BEFORE you read any other file, call any tool, or spawn any agent. Read this file in full every time you detect a creation task.

---

## ⛔ How this file fails — read first

Every reported failure of this plugin has traced to a single root cause: **Gate 1 was skipped because a detailed spec was treated as implicit permission to proceed.**

The cascade, every time:

```
Detailed spec arrives
  → Claude pattern-matches the routing table in CLAUDE.md
  → Spawns the agent without running Gate 1
  → Agent receives unconfirmed spec, no HOST_CONTEXT, no PDK reads
  → Agent falls back to training data
  → Form misclassified (search panel ≠ filter), wrong selectors,
    wrong validators, wrong error wiring
```

**A detailed prompt is NOT implicit consent to skip questions.** The questions exist precisely to surface what the spec leaves implicit — form vs filter classification, container shell, Signal Store vs Store. Skip them and you misclassify.

If you feel the urge to "just route this," that is the signal to return to Gate 1. The routing table is a Gate 2 action. The agent spawn is Gate 3 preparation. **Gate 1 always comes first.**

---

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

### Step 1.3: Project introspection — gather what the user shouldn't have to repeat

Before asking the user anything, gather what's already discoverable from the project. This is non-negotiable — every reported friction point about the gates ("I told you the same thing five times," "you didn't notice my existing store") traces to skipping this step.

Run these reads/globs in parallel where possible:

| Source | What to extract |
|---|---|
| `package.json` | Whether `@ngrx/store` and `@ngrx/signals` are in dependencies/devDependencies |
| `angular.json` | The `prefix` value under `projects.<name>.prefix` (becomes the selector prefix) |
| Glob `**/*.store.ts`, `**/*-store.ts`, `**/*signal-store*.ts` (excluding `node_modules`) | Store candidate paths -- files MATCHING common store-naming patterns. NOT classified -- a glob hit does not prove a file is a Signal Store; it could be an NgRx classic store, a Signal Store feature, a service, or unrelated. Pass them anyway as hints for the user. |
| Glob `**/*.routes.ts`, `**/*-routes.ts`, `app.routes.ts` (excluding `node_modules`) | Route file paths |

Capture the results. You will pass them to the `gate_intake` tool in Step 1.4 — they become pre-filled defaults and detected-options hints in the form the user fills.

The store candidate paths in particular are HINTS, not classifications. The tool surfaces them as "candidate files for the user to pick from" without claiming to know what type they are. If the user picks one to use as an existing Signal Store, you may want to verify by reading just that file before Gate 2 to confirm it actually has `signalStore(...)`.

### Step 1.4: Call `gate_intake` — the tool asks the user, you don't

After Step 1.1's task-type declaration, Step 1.2's detection, and Step 1.3's introspection, call the `gate_intake` tool. Do NOT ask the gate questions yourself in chat — the tool does it.

```
gate_intake({
  taskType: '<container | presentation | service | guard | store | signal-store-feature>',
  hasNgrxStore: <true|false>,
  hasNgrxSignals: <true|false>,
  selectorPrefix: '<from angular.json>',
  storeCandidatePaths: [<from glob>],
  detectedRouteFiles: [<from glob>]
})
```

The tool returns ONE of three shapes:

- `{ source: 'elicitation', confirmedAnswers: {...} }` -- the user's client (CLI Claude Code) rendered an interactive form, the user filled it, here are the answers. Use them. Skip to Step 1.5.
- `{ source: 'fallback', markdownIntake: '<rendered form>' }` -- the user's client (VS Code extension, or older Claude Code) didn't render the form. Show the `markdownIntake` to the user verbatim. Wait for their reply. Parse their reply into the structured shape. Call `gate_intake` AGAIN with `submittedAnswers: {...parsed...}`.
- `{ source: 'submitted', confirmedAnswers: {...} }` -- you passed `submittedAnswers`, the tool validated them, here are the confirmed values. Use them. Skip to Step 1.5.

The tool guarantees the answers are validated against its schema. Do NOT skip the second call when fallback fires -- the validation is what protects against the drift the post-mortem identified.

A detailed prompt is NOT implicit consent to skip the tool. Even when the user's prompt seems to answer every question, run `gate_intake` -- the tool surfaces what the prompt left implicit (the questions exist for a reason; the introspection adds value the prompt can't).

### Step 1.5: Take in the confirmed answers

The tool's `confirmedAnswers` object IS the Gate 1 spec. Restate it briefly to the user in one line ("Building a container with external template, signal store at <path>, route at <path>") so any misclassification is visible. Then proceed to Gate 1's closing routing re-check (below) and Gate 2.

If the user corrects something at Step 1.5, restart the relevant sub-gate -- call `gate_intake` again with the corrected task type or pass the user's correction as `submittedAnswers`.

---

## What each task type's intake covers

The questions below are what the `gate_intake` tool asks for each task type. They live here in GATES.md as the canonical reference — the tool's schema mirrors them. You do NOT ask these yourself; they are documentation of what the tool handles.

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

After Gate 1 completes (including the routing re-check above), every party writing UI/template/HTML/component code reads `PDK.md`, `PDK-FORMS.md`, and `PDK-LAYOUT.md` for the components THEY write.

**The exemption is per-component, NOT per-task.** A "build a defendant details form" task delegates the form presentation to `cp-form-builder` AND keeps the container, store, and routing on the main thread. Both the agent (for the form) AND the main thread (for the container shell) must run Gate 2 for the work they own. Delegating one part of a task to an agent does NOT exempt the parts you keep.

The agent reads the PDK files for the component it writes. The main thread reads the PDK files for the components it writes directly (container, any other presentation components extracted under Gate 1 Q4, anything the agent didn't claim). Re-reads from the SAME party for the SAME component would waste context, but separate components on separate parties do not waste anything — they each need the rules.

If no routing match applies (plain service, plain pipe, plain guard with no template work), skip Gate 2 and go directly to Gate 3.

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
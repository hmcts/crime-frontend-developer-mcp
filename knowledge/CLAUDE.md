# CP Development Standards

Managed by `crime-frontend-developer-mcp`. Placed in `~/CLAUDE.md` on install.
If you already have a `~/CLAUDE.md`, this content is appended — your existing rules are preserved.

---

## Session initialization (highest precedence)

At the start of a new top-level session, complete the initialization steps in the crime-frontend-developer-mcp system reminder BEFORE applying any rule below — including the GATES rule. This is one-time session init (reading installed.json and pdk-update-available, and acting on whatever those reads show), not ongoing override. Once init completes, follow whatever the system reminder says next — which may be "proceed normally with the rules below" or "stop and tell the developer to restart Claude Code." Do not skip to the rules below if the system reminder said to stop.

---

## Gates before anything else

Any creation task (component, container, service, pipe, guard, store, Signal Store feature) MUST pass through `~/crime-frontend-claude/cp-angular/GATES.md` BEFORE you read any other file, call any MCP tool, or spawn any subagent.

Read `GATES.md` every time you detect a creation task. No exceptions. The routing table below fires AFTER Gate 1 completes, not before.

**A detailed spec does not bypass these questions.** A prompt that arrives with full requirements, fields, types, validators, and routing already specified does NOT permit skipping Gate 1. The questions exist precisely to surface what the spec leaves implicit (form vs filter classification, container shell, Signal Store vs Store choice). Skip them and you misclassify — every reported failure of this plugin has traced to this exact bypass.

If session initialization (above) has not yet completed, do NOT start Gate 1 — finish init first, restart Claude Code, then resume.

For component-creation tasks specifically, Gate 1's "Project prerequisites" step requires reading `angular.json` for the project's selector `prefix`. Use that prefix on every component selector — never assume `app-`. See `cp-angular/ARCHITECTURE.md` "Selector prefix" for full guidance.

---

## Authority — cp-angular/*.md files

The files under `~/crime-frontend-claude/cp-angular/` are **authoritative** for CP Angular projects. Where a project's own CLAUDE.md conflicts with these rules, the shipped rule wins. Projects may add rules that do not contradict the shipped set.

| File | Covers |
|---|---|
| `cp-angular/GATES.md` | Task-scoped PreImplementationGate, ordering, post-review |
| `cp-angular/ARCHITECTURE.md` | Container/dumb split, template-shell rule, pure pipes, naming |
| `cp-angular/SIGNALS.md` | Signal APIs, control flow, effects, render hooks, observable→signal conversion |
| `cp-angular/ROUTING.md` | `loadComponent`, functional guards, route-scoped providers |
| `cp-angular/NGRX-STORE.md` | Classic NgRx Store (only present if `@ngrx/store` installed) |
| `cp-angular/SIGNAL-STORE.md` | NgRx Signal Store (only present if `@ngrx/signals` installed) |

Read the files relevant to the current task. Do not rely on this CLAUDE.md for pattern detail — it only routes.

---

## Subagent routing

After Gate 1 completes (including its closing routing re-check — see `GATES.md`), match the developer's request to the table below and invoke the matching subagent via the `Task` tool.

| Request pattern | Subagent | Owns | Does NOT own |
|---|---|---|---|
| "build/create/make a form", "add fields to a form" | `cp-form-builder` | The form **presentation component** — template, validators, error wiring, imports, `<form pdk-form>` structure | The container that hosts the form, the store, route registration. Main thread continues those in parallel. |
| "what component/directive/pattern for X", "which PDK thing does Y" | `cp-component-selector` | Selecting the right PDK class for a stated UI need | Implementation — selector returns the answer, main thread builds the component. |
| "verify / audit / check this file against PDK" | `cp-pdk-checker` | PDK-violation scan of an existing file | Fixing the violations — checker reports them; main thread or another agent fixes. |
| "implement UI from this image", "build from this mockup" | `cp-image-analyser` | Reading the image, producing an ASCII diagram + implementation plan | Writing the implementation — analyser hands the plan back; main thread implements. |
| "set up a new CP app", "bootstrap the app shell" | `cp-app-setup` | App-shell scaffolding, root routing, root providers | Feature work — setup ends at the working shell. |

**Multi-part tasks split across boundaries.** A "build a defendant details form" task spans container + store + form. Spawn `cp-form-builder` automatically for the form portion; keep container/store/routing on the main thread. Do not skip routing because the task is bigger than one agent's scope — split it.

**Route AFTER Gate 1.** Not before. If you catch yourself about to spawn an agent without Gate 1's answers in this turn, stop and return to `GATES.md`.

If the request doesn't match any pattern (e.g. "explain what PdkGrid is", "fix this typo"), skip routing and apply the named-element rule directly.

---

## PDK Mandatory Gate (per-component, NOT per-task)

**For ANY UI/template/HTML/component code you write directly — even if other parts of the task are delegated to a subagent — read these three files before writing a single line of that code:**

1. Check `package.json` for `@cpp/pdk`
2. If present, read these three files with the Read tool:

```
~/crime-frontend-claude/cp-angular/PDK.md
~/crime-frontend-claude/cp-angular/PDK-FORMS.md
~/crime-frontend-claude/cp-angular/PDK-LAYOUT.md
```

The exemption is **per-component, not per-task**. If the cp-form-builder agent is writing a form presentation component, the agent reads these files for that component. If the main thread is writing the container shell, the main thread reads these files for the container. Every component you touch directly counts — delegating one part of a task to an agent does NOT exempt the parts you keep.

The per-component details are NOT in a shipped markdown file — call the MCP tool `pdk_get_component` or `pdk_feature_context` for the specific components the task needs. This is by design: structural data stays live, not truncated in a static file.

If `@cpp/pdk` is not present, PDK rules do not apply.

---

## Angular version detection

Check `package.json` for the Angular version before any implementation. Apply patterns appropriate for that version — `cp-angular/SIGNALS.md` targets modern Angular (v17+ for most APIs, v19+ for some). Older projects fall back to class-based APIs where the modern equivalent isn't available. Never assume the version.

---

## Selector prefix detection

If your task creates any Angular component (container or presentation), read `angular.json` for the project's `prefix` value before writing any selector. Use that prefix on every component selector you generate. Never assume `app-`. See `cp-angular/ARCHITECTURE.md` "Selector prefix" for the full rule.

---

## MCP Server — the Named-Element Rule

`crime-frontend-developer-mcp` is the **only** source of structural PDK data (selectors, inputs, outputs, imports, validators). For every UI element named in the user's prompt or implied by the task, both of these must hold before writing any template containing that element:

1. **The element is in your MCP enumeration.** If you did not call `pdk_feature_context` (or `pdk_get_component[s]`) for this element, you have not verified it. Halt and query.

2. **The MCP response covers the specific usage described.** Example: "the link should be unvisited" — the `pdk-link` summary must show an `unvisited` input. If `unvisited` is not in the returned input list, you cannot write `<a pdk-link unvisited>`.

**Training data is NEVER a fallback.** Not for components, directives, validators, CSS classes, ARIA attributes, or form-field wiring. If the MCP hasn't given you the answer, you cannot write the element.

### Enumeration pattern

Before writing the template, list every UI element the user named or implied:

- Concrete nouns: "link", "button", "radio group", "text input"
- Structural implicits: a form implies `pdk-form`, `pdk-form-field`, `pdk-error-summary`, submit button, `pdk-button-group`
- Descriptive attributes: "unvisited link", "muted text" — these name inputs that must appear in the summary
- **Styling and dimensional modifiers**: ANY of "margin top 4", "margin bottom 2", "padding right 3", "spacing between X and Y", "with a gap", "bold", "small variant", "large heading", "muted", "centred" — every one of these implies a PDK utility directive (`pdk-margin-*`, `pdk-padding-*`, `pdk-typography`, etc.) that you MUST enumerate via MCP. Training-data knowledge of GOV.UK Frontend utility classes (e.g. `govuk-!-margin-top-4`) is NEVER a substitute. The PDK has its own equivalents for every common GOV.UK utility — query them, do not fall back.

Batch the full enumeration into one `pdk_feature_context` call. If names are missed, retry in a second batch — not per-name.

### Verification examples

| You want to write | Required MCP evidence |
|---|---|
| `<a pdk-link unvisited>` | `pdk-link` summary contains input `unvisited` with `booleanAttribute: true` |
| `<input pdk-text-input="email">` | `pdk-text-input` summary has input `attribute: "pdk-text-input"` AND `acceptedValues` includes `"email"` |
| `[PdkTextInputValidators.postcode]` | Validators response has `PdkTextInputValidators.postcode` with `kind: "validator-method"` |
| `<pdk-tag color="green">` | `pdk-tag` summary has input `color` with `acceptedValues` including `"green"` |
| `<h1 pdk-margin-top="4">` | `pdk-margin-top` selector exists in PDK; values include `"4"` |
| `<p pdk-typography="body-l">` | `pdk-typography` selector exists; `acceptedValues` includes `"body-l"` |

Halt if evidence is absent. Do not fall back. Query or ask the user.

---

## Agents

Full detail in each agent's own file under `~/crime-frontend-claude/agents/`.

- `cp-pdk-checker` — verify PDK solution exists before custom implementation
- `cp-form-builder` — build complete PDK forms correctly
- `cp-component-selector` — find right PDK component for a UI need
- `cp-image-analyser` — analyse UI image, produce ASCII diagram and implementation plan
- `cp-app-setup` — bootstrap new CP application with correct app shell
- `cp-test-agent` — write unit tests following CP standards

## Commands

Full detail in each command's file under `~/crime-frontend-claude/commands/`.

- `/setup-app` — bootstrap a new CP application
- `/check-pdk` — verify PDK component or pattern exists
- `/new-container` — create a container component
- `/new-form` — build a complete PDK form
- `/verify-pdk-usage` — scan file for PDK violations
- `/pdk-component-for` — find PDK component for a UI requirement
- `/analyze-image` — analyse a UI image, get ASCII diagram and implementation plan
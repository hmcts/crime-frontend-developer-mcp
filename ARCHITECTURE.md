# Architecture -- `@hmcts/crime-frontend-developer-mcp`

This document is the structural reference for the plugin. It describes how
the plugin is organised, what every tool does, how the AST extraction
pipeline produces the knowledge it surfaces, how OAuth secures
per-developer GitHub access, and how the dev-machine setup and update
flows wire to the runtime. For the *why* and the broader value
proposition, read [PROJECT-OVERVIEW.md](./PROJECT-OVERVIEW.md). For
hands-on setup, read [RUN-LOCALLY.md](./RUN-LOCALLY.md).

## Contents

1. [What the plugin is, in one paragraph](#1-what-the-plugin-is-in-one-paragraph)
2. [System map](#2-system-map)
3. [Module layout](#3-module-layout)
4. [The AST extraction pipeline](#4-the-ast-extraction-pipeline)
5. [The tool surface](#5-the-tool-surface)
6. [The setup_workspace lifecycle](#6-the-setup_workspace-lifecycle)
7. [The update_knowledge lifecycle](#7-the-update_knowledge-lifecycle)
8. [The SessionStart hook on the dev machine](#8-the-sessionstart-hook-on-the-dev-machine)
9. [The instructions field -- three-branch first-action flow](#9-the-instructions-field----three-branch-first-action-flow)
10. [The agents and commands](#10-the-agents-and-commands)
11. [The OAuth security model](#11-the-oauth-security-model)
12. [Dev mode vs prod mode](#12-dev-mode-vs-prod-mode)
13. [Performance, caching, and measured numbers](#13-performance-caching-and-measured-numbers)
14. [Error model](#14-error-model)
15. [Known limitations and active iterations](#15-known-limitations-and-active-iterations)
16. [Extension points](#16-extension-points)

---

## 1. What the plugin is, in one paragraph

`@hmcts/crime-frontend-developer-mcp` is an MCP server that connects
Claude Code to the live source of the HMCTS Crime Platform Design Kit
(`hmcts/cpp-ui-pdk2`). It surfaces every PDK component, validator, type,
input, output, template and example as MCP tools the model can query in
real time. It also seeds the developer's machine with a curated knowledge
base (rule files, agents, slash commands, hooks) on first connection,
and refreshes that knowledge whenever PDK source changes upstream. The
server is built on top of `@hmcts/crime-mcp-register` and adds three
things that register doesn't and shouldn't: the PDK-specific tools, the
dev-machine seeding payload, and the cp-angular knowledge content.

## 2. System map

Three machines participate in a fully wired production deployment:

```
+------------------+        +-------------------------+        +-------------+
|                  |  SSE   |                         |  HTTP  |             |
|   Claude Code    +------->+  crime-frontend-        +------->+  GitHub     |
|   (developer's   |        |  developer-mcp          |        |  REST API   |
|   machine)       |<-------+  (hosted server)        |<-------+             |
|                  |        |                         |        |             |
+------------------+        +-------------------------+        +-------------+
        ^                              ^
        |                              |
        | reads/writes                 | uses developer's
        | local files                  | GitHub OAuth token
        v                              | (via session context)
+------------------+                   |
| dev's home dir:  |                   |
|  ~/.claude/      |                   |
|  ~/CLAUDE.md     |                   |
|  ~/crime-fronte- |                   |
|  nd-claude/      |                   |
+------------------+                   |
                                       |
                            +---------------------+
                            | hmcts/cpp-ui-pdk2   |
                            | hmcts/crime-fronte- |
                            | nd-developer-mcp    |
                            +---------------------+
```

Three things to notice:

1. **The plugin server holds no persistent developer state.** All seeding
   on the developer's disk happens through `setup_workspace` and
   `update_knowledge`, which return one-time download URLs for tar.gz
   bundles plus structured CLAUDE.md / settings.json mutations. Claude
   on the developer's machine fetches the bundle (`curl` + `tar -xf`),
   then applies the small mutations with Read+Write. The server itself
   is stateless across restarts (sessions are GC'd; bundles in the
   payload store are single-use with a 5-minute TTL backstop).
2. **GitHub access is per-developer, not server-wide.** When OAuth is
   enforced, every GitHub call inside a tool handler runs under the
   identity of the authenticated developer's session. There is no shared
   service-account PAT in production.
3. **Local development collapses the same diagram.** In dev mode the
   server runs on the developer's own machine on `localhost:3000`. The
   knowledge-fetch path reads from the local filesystem instead of GitHub
   (no per-call GitHub round-trip), and OAuth is optional. The code paths
   are the same; the data sources change. See
   [section 12](#12-dev-mode-vs-prod-mode).

## 3. Module layout

```
crime-frontend-developer-mcp/
+-- src/
|   +-- index.ts                  Entry point; wires tools, prompts, OAuth, transport
|   +-- config.ts                 Repo configs (PDK_REPO, SELF_REPO) and known paths
|   +-- angular/
|   |   +-- detect.ts             Filter PDK source files to candidates worth parsing
|   +-- components/
|   |   +-- summary.ts            AST extractor: PDK component -> ComponentSummary
|   |   +-- index-map.ts          Cross-file type resolver (string unions, interfaces)
|   |   +-- barrel.ts             Resolves "where is this component imported from"
|   +-- validators/
|   |   +-- extract.ts            AST extractor: validator classes -> ValidatorInfo[]
|   +-- tools/
|   |   +-- pdk-tools.ts          14 tools: list/get/diff/search/feature_context/docs/app
|   |   +-- setup-workspace.ts    Seed dev's machine on first connection
|   |   +-- update-knowledge.ts   Refresh dev's machine when PDK source has moved
|   |   +-- gate-intake.ts        Gate 1 structured intake -- elicits answers via the MCP
|   |   |                         elicitation protocol with Markdown fallback for clients
|   |   |                         that don't render the form. Single tool with discriminating
|   |   |                         taskType arg covering all six Gate 1 sub-types.
|   |   +-- _test-elicitation.ts  Diagnostic tool exercising the elicitOrFallback round-trip.
|   |   |                         Underscore-prefixed for opt-in surface; safe to remove later.
|   +-- prompts/
|   |   +-- setup-pdk.ts          Slash-command prompts (setup, update_knowledge)
|   +-- setup/
|       +-- mode.ts               Resolves dev / prod / stdio mode + base URL for download links
|       +-- version-loader.ts     Serves /version endpoint (consumed by SessionStart hook)
|       +-- knowledge-fetcher.ts  Source-specific reads: dev=disk, prod=GitHub
|       +-- payload.ts            Builds the SetupPayload (files, mutations, encoding contract)
|       +-- apply-payload.ts      Legacy/test-only: in-process payload application. Tools
|       |                         no longer use it -- payloads are bundled into a tar.gz
|       |                         (via crime-mcp-register's buildTarGz) and Claude applies
|       |                         them on the developer's machine.
|       +-- hook-template.ts      Bash + PowerShell SessionStart hook scripts
+-- scripts/
|   +-- generate-pdk-md.ts        Offline knowledge regenerator (DevOps-runnable)
+-- knowledge/                    Source-of-truth knowledge content (ships to devs on setup)
|   +-- CLAUDE.md                 Developer-machine CP rules (merged into ~/CLAUDE.md)
|   +-- PDK-COMPONENTS.md         Diff-baseline (NOT shipped; runtime tools serve this)
|   +-- version.json              Combined-hash file (consumed by SessionStart hook)
|   +-- agents/                   7 task-specific agents (cp-form-builder, etc.)
|   +-- commands/                 7 slash-command markdown files
|   +-- cp-angular/               Per-rule knowledge files (always-shipped + conditional)
|       +-- ARCHITECTURE.md       Container/presentation patterns
|       +-- GATES.md              Pre-implementation gates Claude must pass
|       +-- ROUTING.md            Route-tree conventions
|       +-- SIGNALS.md            Signal patterns
|       +-- PDK.md                PDK orientation (auto-generated)
|       +-- PDK-FORMS.md          Forms catalogue (auto-generated)
|       +-- PDK-LAYOUT.md         Layout rules (handwritten)
|       +-- NGRX-STORE.md         Conditional: only if project has @ngrx/store
|       +-- SIGNAL-STORE.md       Conditional: only if project has @ngrx/signals
+-- README.md
+-- PROJECT-OVERVIEW.md / .html   The "why" document
+-- ARCHITECTURE.md / .html       This document
+-- RUN-LOCALLY.md                Step-by-step local setup guide
+-- EXERCISE-WITNESS-REGISTER.md / .html  The canonical demo prompt
+-- GENERATOR.md                  DevOps notes for the generate-pdk-md script
```

Total source: ~6,400 lines TypeScript across 19 files. The two heaviest
files are the AST extractors (`summary.ts` at 1,351 lines,
`generate-pdk-md.ts` at 866). Everything else stays under 700 lines per
file deliberately -- truncation risk in MCP responses goes up sharply
above ~400 lines for INSTRUCTIONS-field content; tool descriptions and
tool source files have more headroom but the discipline holds.

## 4. The AST extraction pipeline

The plugin's defining technical claim: every fact about PDK that Claude
sees comes from a single AST walk over the live source. There is no
hand-curated component catalogue, no parallel regex extraction code, no
"description database" that drifts when PDK changes. The same extractors
power both the runtime MCP tools and the offline knowledge generator.

### Why this matters

Earlier iterations used regex-based extraction. Two real failures
surfaced in the first production-shaped test:

1. **Inputs inherited from a base class were invisible.** The regex only
   walked the primary class body. A component that inherited inputs from
   a base class (common in PDK because of `BaseInputComponent`) reported
   zero inputs.
2. **Object-literal types truncated at embedded semicolons.** A property
   typed `errorMessages?: { rule: string; message: string }[]` was
   reported as `errorMessages?: { rule: string` because the regex
   stopped at the first `;`. Bespoke brace-tracking patches helped but
   each new pattern -- generics, unions, `extends` chains -- meant
   another regex tweak.

Both classes of failure are free with an AST walk. More importantly,
every *future* unusual pattern -- getter/setter inputs, HostBindings,
mixins, union types with nested generics, renamed imports -- gets
extracted correctly without having to hand-roll more regex.

### What gets extracted

For each PDK source file, `summariseFile` (in `src/components/summary.ts`)
walks the AST and produces zero or more `ComponentSummary` records. The
shape:

```ts
interface ComponentSummary {
  selector: string;                    // CSS selector from @Component/@Directive
  className: string;                   // TypeScript class name
  file: string;                        // Repository-relative path
  angularType: 'component' | 'directive' | 'pipe';
  inputs: InputInfo[];                 // Including inherited (one level deep)
  outputs: OutputInfo[];               // Including signal output() form
  cvaValueType: string | null;         // ControlValueAccessor's writeValue type
  formFieldControl: 'v1' | 'v2' | null;
  importFrom: string;                  // npm name resolved from path
  importAs: ImportAs;                  // const-array vs direct export
  inputsComplete: boolean;             // false when extends-chain unresolved
  changeWarnings: string[];            // human-readable explanation if inputsComplete=false
}
```

`InputInfo` itself is structured: `name`, `attribute` (when @Input
aliases), `type`, `required`, `isSignal`, optional `acceptedValues` for
string-union typed inputs, optional `typeShape` for inlined object types,
`acceptsBareAttribute` for boolean inputs, JSDoc description.

The AST walk handles every Angular input pattern present in PDK today:

- `@Input()` decorator-form
- `@Input({ required: true })` signal-flag form
- The `foo!: T` definite-assignment form
- Signal `input()` / `input.required()` / `model()` factories
- `@Output()` decorator-form (`EventEmitter<T>`)
- Signal `output<T>()` factory
- One level of `extends`-chain traversal (when the base class is in the
  same file). When the base is external, the summary carries
  `inputsComplete: false` with an explanation in `changeWarnings`.
- ControlValueAccessor's `writeValue(value: T)` signature -- detects the
  CVA value type
- `FormFieldControl` V1/V2 shape via providers metadata + implements
  clauses
- Multi-class files: every decorated class gets its own summary, so
  `radio.component.ts` correctly produces separate records for
  `PdkRadioGroupComponent` and `PdkRadioButtonComponent`

### Cross-file type resolution

A real example: `PdkButtonComponent` has an input
`color?: PdkColor`, where `PdkColor` is `'primary' | 'secondary' | 'warn' | ...`
declared in a separate file. A naive AST walk would just report the type
name as `'PdkColor'`. Useless to the model.

The plugin's `index-map.ts` builds a project-wide map at startup:

```ts
type CrossFileTypeResolver = (typeName: string) => string | null;
```

When `summariseFile` encounters an unknown type name, it consults the
resolver. If the resolver returns the type's source (e.g.
`'primary' | 'secondary' | 'warn'`), the summary's `acceptedValues`
field is populated. The same path resolves interface and object-literal
type aliases into a `typeShape` string -- so `errorMessages?:
ErrorMessageConfig[]` becomes `errorMessages?: { rule: string; message:
string }[]` when the model reads it.

### The barrel resolver

`barrel.ts` answers a question that's both technical and crucial for
correctness: "what import path does the developer write for this
component?"

PDK components ship in two forms:

- **Const arrays** (most components). The component is a member of a
  re-exported array like `PdkButton = [PdkButtonComponent,
  PdkButtonIcon, ...]`. The developer writes `imports: [PdkButton]`,
  Angular flattens.
- **Direct exports** (the rare cases). The class itself is exported.
  The developer writes `imports: [PdkSelectComponent]`.

Getting this wrong produces a compile error that's tedious to debug --
the developer adds the array name to imports, but the array doesn't
exist; or they add the component class to imports, but the surrounding
co-decorator pair doesn't get pulled in. The barrel resolver walks
`projects/pdk/src/public_api.ts` (or `public-api.ts` in some directory
naming styles) and tags each summary with the right form, plus the
collections it's a member of.

Result: every `pdk_get_component` response includes a `usageExample`
that the developer can paste literally:

```ts
// Standalone component -- never spread, Angular flattens automatically:
imports: [PdkButton]

// NgModule (legacy code only) -- spread required:
imports: [...PdkButton]
```

### Validator extraction

`src/validators/extract.ts` is a separate AST walk specifically for
validator classes. The reason it's separate: validators have a subtle
distinction the component AST doesn't care about.

```ts
//  validator-method: first parameter IS an AbstractControl.
//  The method itself IS a ValidatorFn. Reference WITHOUT parens.
static postcode(control: AbstractControl) { ... }
//  Usage:    validators: [PdkTextInputValidators.postcode]

//  factory: first parameter is a domain value (number, Date, etc.).
//  The method RETURNS a ValidatorFn. Call it with the value.
static maxValue(max: number): ValidatorFn { ... }
//  Usage:    validators: [InputValidators.maxValue(10)]
```

The only way to distinguish A from B is by inspecting the first
parameter's type in the AST. An earlier extractor flagged both as
`isMethod: true`, which sent Claude down the "call with parens" path for
A too -- producing compile errors like `PdkTextInputValidators.postcode()
` (missing required `AbstractControl` argument). The current
extractor classifies correctly.

The class-discovery side has a similar history. PDK ships three
validator-bearing classes: `PdkTextInputValidators`, `InputValidators`,
`DateValidators`. A naive regex `/^Pdk\w*Validators$/` excluded two of
the three. The current extractor accepts any class whose name ends in
`Validators` OR contains at least one static member whose signature fits
the `ValidatorFn` shape.

### Self-reported confidence

When the extractor knows it couldn't see everything -- typically when a
class extends an external base -- the returned summary carries
`inputsComplete: false` and `changeWarnings: [...]` with a human-readable
explanation. The runtime tools surface these warnings to Claude
verbatim. The plugin doesn't pretend completeness it can't deliver, so
the model knows when to ask for more context.

### Single source of truth

The final point: the same extractors run in two places.

- **At runtime** -- when Claude calls `pdk_get_component`, the tool
  fetches the file via the GitHub client, runs `summariseFile`, returns
  the summary as JSON.
- **At generation time** -- when DevOps runs `npm run generate:pdk`, the
  same `summariseFile` is called for every PDK component file, and the
  results are rendered into `knowledge/PDK.md`,
  `knowledge/PDK-COMPONENTS.md`, and `knowledge/PDK-FORMS.md`. These
  knowledge files are checked into git and shipped to developer machines
  on `setup_workspace`.

There is no second extractor. Drift between "what Claude sees at runtime"
and "what the static knowledge says" cannot happen because there is no
second source.

## 5. The tool surface

Eighteen tools total. Two manage the plugin lifecycle; one captures
Gate 1 specs from the developer; one is an elicitation diagnostic;
fourteen are PDK queries.

### Lifecycle tools

| Tool                | Purpose                                                                |
|---------------------|------------------------------------------------------------------------|
| `setup_workspace`   | First-time install: writes ~24 files, registers SessionStart hook      |
| `update_knowledge`  | Refresh: writes refreshed files (incl. updated hook scripts), clears the update flag |

Both tools accept `hasNgrxStore` and `hasNgrxSignals` as `"true"`/`"false"`
strings -- driving conditional fetch of `NGRX-STORE.md` and
`SIGNAL-STORE.md`. Claude reads `package.json` before calling either.

### Gate 1 intake tools

| Tool                  | Purpose                                                              |
|-----------------------|----------------------------------------------------------------------|
| `gate_intake`         | Captures Gate 1 specs for any task type via elicitation + Markdown fallback |
| `_test_elicitation`   | Diagnostic that exercises the elicitOrFallback round-trip            |

`gate_intake` is the entry point for all creation tasks. Claude is
instructed in `GATES.md` to:

1. Declare the task type (one of: container, presentation, service,
   guard, store, signal-store-feature)
2. Run project introspection (read `package.json`, read `angular.json`,
   glob common store and route file patterns)
3. Call `gate_intake` with `taskType` plus the introspection results

The tool then either elicits answers via the MCP elicitation protocol
(Claude Code 2.1.76+ rendering an interactive form) or returns a
Markdown intake form Claude shows the developer. On the fallback path,
Claude parses the developer's reply and re-calls `gate_intake` with
`submittedAnswers` populated for schema validation. Either path
returns `{ source, taskType, confirmedAnswers }` -- the same Gate 1
spec regardless of how it was captured.

The internal switch on `taskType` keeps the elicit-or-fallback
boilerplate in one place. Each task type's schema, defaults, and
Markdown fallback live in a `specFor(taskType, introspection)` helper
that builds them lazily based on detected packages and candidate paths.

`_test_elicitation` is provided so a developer can verify their client
environment renders elicitation correctly. It exercises every primitive
schema type (boolean, enum string, multi-select array, plain string,
integer with min/max) and reports back `meta.path` (`'elicitation' |
'fallback'`), the action that came back, and any error captured.

### PDK query tools

The query tools fall into five clusters.

**Component queries (5 tools):**

| Tool                  | Returns                                                        |
|-----------------------|----------------------------------------------------------------|
| `pdk_list_components` | Every selector + class name + file path                        |
| `pdk_get_component`   | Full summary for one component, by name or selector            |
| `pdk_get_components`  | Bulk fetch -- one summary per name in the request              |
| `pdk_get_template`    | Raw template HTML for one component                            |
| `pdk_get_exports`     | Const-array contents for `imports: [...]` resolution           |

**Type queries (1 tool):**

| Tool             | Returns                                                             |
|------------------|---------------------------------------------------------------------|
| `pdk_get_types`  | All exported `type X = ...` and `interface X { ... }` from PDK      |

**Validator queries (1 tool):**

| Tool                  | Returns                                                        |
|-----------------------|----------------------------------------------------------------|
| `pdk_get_validators`  | All validator classes + members + their distinction (method/factory) |

**Search queries (2 tools):**

| Tool             | Returns                                                             |
|------------------|---------------------------------------------------------------------|
| `pdk_search`     | Substring search across the live PDK source                         |
| `pdk_diff_components` | Components added/removed/changed since the last knowledge generation |

**Documentation + application queries (5 tools):**

| Tool                       | Source                                                              |
|----------------------------|---------------------------------------------------------------------|
| `docs_list_all`            | `projects/docs/src/app` (handwritten PDK docs)                      |
| `docs_get_page`            | One docs page by slug                                               |
| `docs_get_style_guide`     | Style guide content                                                 |
| `docs_get_getting_started` | Getting started content                                             |
| `app_list_features`        | `projects/application` (the canonical PDK reference application)    |
| `app_get_feature`          | One feature directory                                               |
| `app_get_form_examples`    | All form-shaped example components from the reference app           |

**Composite query (1 tool):**

| Tool                  | Returns                                                        |
|-----------------------|----------------------------------------------------------------|
| `pdk_feature_context` | One round-trip: bulk components + their templates + types + validators |

`pdk_feature_context` is the most-used tool in practice. Building a
single feature typically needs 5--10 component summaries, their
templates, the types they reference, and the validators that constrain
their inputs. Without this composite, Claude makes 15--30 sequential
tool calls. With it, one call returns everything wired together.

### Caching at the tool level

The 14 PDK tools all go through `crime-mcp-register`'s GitHub client, which
caches at two tiers (tree + file) with a 24-hour TTL. First call to
`pdk_list_components` warms the tree cache; subsequent component-fetch
calls hit the blob endpoint by SHA, skipping a directory walk inside
GitHub.

Cache invalidation paths:

- 24-hour TTL (automatic)
- `setup_workspace` invalidates before fetching (so a fresh install always sees current source)
- `update_knowledge` invalidates before fetching
- `POST /invalidate-cache` on the SSE server (used by post-deploy hooks)

## 6. The setup_workspace lifecycle

What happens when a developer connects to the server for the first time:

```
+-------------------+
| Claude Code       |
| connects to       |
| crime-frontend-   |
| developer-mcp     |
+--------+----------+
         |
         | 1. instructions field reaches Claude (as system-prompt content)
         v
+-------------------+
| Claude reads      |
| ~/.crime-frontend-|
| developer-mcp/    |
| installed.json    |  -> ENOENT (workspace not installed)
+--------+----------+
         |
         | Claude runs Bash: test -f ~/.claude/pdk-update-available && echo PENDING || echo NONE
         | (existence-only check; the file is a zero-byte marker)
         v
+-------------------+
| Claude reads      |
| package.json,     |
| detects ngrx      |
| flags. Runs       |
| `uname -s` to     |
| determine the     |
| client platform.  |
+--------+----------+
         |
         | 2. setup_workspace(hasNgrxStore, hasNgrxSignals, clientPlatform)
         v
+-------------------+
| MCP server        |
| handler:          |
|                   |
|  a) fetchPdk      |  --> GitHub: knowledge/cp-angular/PDK.md, etc.
|     Knowledge()   |  (or local FS in dev mode)
|                   |
|  b) fetchCpAngular|  --> conditional fetches based on flags
|     Knowledge()   |
|                   |
|  c) fetchAgents   |  --> 7 agent files + 7 command files
|     AndCommands() |
|                   |
|  d) buildHook     |  --> bash + powershell SessionStart scripts
|     Scripts()     |  (clientPlatform decides which is registered)
|                   |
|  e) buildSetup    |  --> assembles SetupPayload (24+ files, encoding contract,
|     Payload()     |       claudeMdMerge, settingsUpdate, flagsToDelete)
|                   |
|  f) buildTarGz()  |  --> turns payload.files into a single Buffer
|     storePayload()|       stashed in the in-memory single-use store
+--------+----------+
         |
         | 3. tool returns: { downloadUrl, claudeMdMerge, settingsUpdate,
         |                    flagsToDelete, instructions, ... }
         v
+-------------------+
| Claude on the dev's machine:                          |
|                                                       |
|  a) Bash/PowerShell:  curl <url> + tar -xf -C $HOME   |
|     (single-use download; server deletes on first GET)|
|                                                       |
|  b) Read+Write ~/CLAUDE.md:                           |
|     marker-bounded merge, encoding-correct            |
|                                                       |
|  c) Read+Write ~/.claude/settings.json:               |
|     register SessionStart hook (idempotent dedupe)    |
|                                                       |
|  d) Bash rm -f / PowerShell Remove-Item:              |
|     each path in flagsToDelete (best-effort)          |
+--------+----------+
         |
         v
+-------------------+
| Claude tells dev: |
| "Setup complete.  |
|  Restart Claude   |
|  Code."           |
| HALTS -- does not |
| continue with the |
| dev's original    |
| request           |
+-------------------+
```

### What lands on the developer's machine

```
~/.crime-frontend-developer-mcp/
+-- installed.json              install marker -- presence means setup ran
+-- version.json                copy of the knowledge version hash

~/CLAUDE.md                     marker-bounded section merged in
                                (preserves any existing content outside markers)

~/crime-frontend-claude/cp-angular/
+-- ARCHITECTURE.md             always shipped
+-- GATES.md                    always shipped
+-- ROUTING.md                  always shipped
+-- SIGNALS.md                  always shipped
+-- PDK.md                      always shipped
+-- PDK-FORMS.md                always shipped
+-- PDK-LAYOUT.md               always shipped
+-- NGRX-STORE.md               only if hasNgrxStore=true
+-- SIGNAL-STORE.md             only if hasNgrxSignals=true

~/.claude/agents/
+-- cp-app-setup.md
+-- cp-component-selector.md
+-- cp-form-builder.md
+-- cp-image-analyser.md
+-- cp-layout-agent.md
+-- cp-pdk-checker.md
+-- cp-test-agent.md

~/.claude/commands/
+-- analyze-image.md
+-- check-pdk.md
+-- new-container.md
+-- new-form.md
+-- pdk-component-for.md
+-- setup-app.md
+-- verify-pdk-usage.md

~/.claude/hooks/
+-- pdk-version-check.sh         bash version
+-- pdk-version-check.ps1        PowerShell version (Windows)

~/.claude/settings.json          modified -- SessionStart hook registered
```

The total is ~24-26 files depending on the conditional flags. All
written as UTF-8 without BOM. The tarball is generated server-side as
UTF-8 no-BOM bytes; `tar -xf` preserves them verbatim on extraction --
no client-side encoding logic, no PowerShell write-pitfalls.

### Why the bundle path

The original architecture had `setup_workspace` return all 24 files as
JSON in the tool result. For ~50 KB of content this caused two failure
modes:

1. **Tool result too large.** Claude Code spilled the response to a
   temp file, forcing extra Read calls. Slow and complicated.
2. **Encoding drift.** Claude reached for PowerShell to handle the
   bulk write, and PowerShell's `[System.Text.Encoding]::UTF8` writes
   files with a BOM. CLAUDE.md ended up corrupted on Windows.

The bundle path fixes both: the tool result is small (just URL +
mutations), the bulk content travels as a binary tarball, and `tar -xf`
preserves the original UTF-8-no-BOM bytes regardless of platform.

### Idempotency

`setup_workspace` is safe to re-run. The tarball overwrites existing
files; the CLAUDE.md merge replaces the marker-bounded section in place
without disturbing other content. The hook registration is deduped
against the existing `settings.json` -- a stale hook entry from an
earlier install (e.g. with a mode argument the current version no
longer takes) is removed; user-added hooks under the same key are
preserved.

### Failure model

Each step in the apply sequence (curl, tar, claudeMdMerge, settingsUpdate,
flagsToDelete) reports its own success/failure. Partial failure is
possible: the tarball may extract while the settings.json mutation
fails, for example. Claude is instructed to surface the partial state
to the developer rather than retry blindly. The single-use download
URL means a retry cannot replay the original bundle -- a fresh
`setup_workspace` call generates a new URL.

## 7. The update_knowledge lifecycle

What happens when PDK source has moved upstream and the developer's
local rules are stale:

```
1. DevOps runs `npm run generate:pdk` against the latest PDK source.
   The generator computes a fresh combined hash and writes it to
   knowledge/version.json. The generator's --check mode would have
   failed CI if the developer hadn't done this, so the hash on the
   server reflects current PDK.

2. The dev's machine starts a new Claude Code session.

3. SessionStart hook fires. The hook fetches localhost:3000/version
   (dev mode) or the configured remote URL, compares the remote hash
   against the local hash in ~/.crime-frontend-developer-mcp/version.json,
   and creates ~/.claude/pdk-update-available when they differ.

4. Claude Code initialises. The instructions field reaches Claude.
   Claude reads:
     a) ~/.crime-frontend-developer-mcp/installed.json -- exists
     b) ~/.claude/pdk-update-available           -- exists
   Both succeed -- Claude is in the "update pending" branch.

5. Claude tells the developer briefly that an update is available
   and asks whether to apply now or defer. Waits for the answer.

6a. Apply now:
    - Claude reads package.json
    - Calls update_knowledge(hasNgrxStore, hasNgrxSignals)
    - Server fetches and applies the refresh payload
    - Update flag is deleted by the apply step
    - Local version.json is overwritten with the fresh hash
    - Tool returns
    - Claude asks the developer to restart Claude Code; halts.

6b. Defer:
    - Claude proceeds with the developer's request
    - Does not check the flag again in this session
```

### What the apply step touches

`update_knowledge` returns a smaller payload than `setup_workspace`. The
differences:

- The download URL points at a tarball containing **only** the
  knowledge files (cp-angular rule files, agents, commands) plus the
  refreshed `version.json`. No hook scripts, no install marker.
- The response includes `claudeMdMerge` (the marker-bounded section in
  `~/CLAUDE.md` gets replaced) but NOT `settingsUpdate` -- the
  SessionStart hook is preserved as set at first install.
- `flagsToDelete` always includes `~/.claude/pdk-update-available` --
  Claude deletes the flag as part of the apply, clearing the trigger
  for next session.
- The install marker at `~/.crime-frontend-developer-mcp/installed.json`
  is NOT in the bundle and is NOT touched. Set once at first setup,
  preserved across all updates.

The Claude-side apply sequence is:

1. Bash/PowerShell: `curl <downloadUrl>` + `tar -xf -C $HOME`
2. Read+Write `~/CLAUDE.md` for the marker-bounded merge
3. Bash `rm -f` / PowerShell `Remove-Item` for each path in `flagsToDelete`

### Why ASK first

Originally the plan was for Claude to auto-run `update_knowledge`
when it saw the flag. Real-world testing showed the failure mode:
the developer would be mid-task, Claude would unexpectedly run the
update, write 22 files, and ask for a restart. The developer's
in-progress work was disrupted. Worse: the developer didn't always
know the update had happened, and continued working on a session
whose rule files were partly the old set, partly the new set
(some rules read into the system prompt at session start; others
read by Claude at request time).

The ask-first behaviour is safer: the developer chooses when to
take the restart. Defer is always an option. The flag stays set
until they explicitly confirm.

## 7b. The gate_intake lifecycle

What happens when a developer asks Claude to create something:

```
+-------------------+
| Developer prompt: |
| "build me a       |
|  defendant        |
|  details form"    |
+--------+----------+
         |
         | 1. Claude reads ~/CLAUDE.md (already in context)
         |    -- sees the gate-first rule and the routing table
         v
+-------------------+
| Claude reads      |
| GATES.md          |  -- in full, before any file write or tool call
+--------+----------+
         |
         | 2. Step 1.1: declare task type
         |    -> "I'm treating this as a container creation task"
         |
         | 3. Step 1.2: confirm via detection rules
         |    -> "form" + "feature" -> container creation
         v
+-------------------+
| Step 1.3:         |
| project           |  Read package.json (ngrx flags)
| introspection     |  Read angular.json (selector prefix)
|                   |  Glob **/*.store.ts, **/*-store.ts,
|                   |    **/*signal-store*.ts (store candidates)
|                   |  Glob **/*.routes.ts, **/*-routes.ts,
|                   |    app.routes.ts (route files)
+--------+----------+
         |
         | 4. Step 1.4: call gate_intake
         v
+-------------------+
| gate_intake({     |
|   taskType:       |
|     'container',  |
|   hasNgrxStore,   |
|   hasNgrxSignals, |
|   selectorPrefix, |
|   storeCandidate  |
|     Paths,        |
|   detectedRoute   |
|     Files         |
| })                |
+--------+----------+
         |
         | 5. Tool dispatches on taskType, builds spec:
         |    schema (with detected paths as defaults),
         |    defaults function, markdownIntake template
         |
         | 6. elicitOrFallback(message, schema, defaults)
         |
         |  +--- Path A: client supports + accepts ---+
         |  |    return {                              |
         |  |      source: 'elicitation',              |
         |  |      taskType,                           |
         |  |      confirmedAnswers: <user input>      |
         |  |    }                                     |
         |  +-----------------------------------------+
         |
         |  +--- Path B: client doesn't render -------+
         |  |   (VS Code MCP extension auto-declines, |
         |  |    or Claude Code older than 2.1.76)    |
         |  |    return {                              |
         |  |      source: 'fallback',                 |
         |  |      taskType,                           |
         |  |      markdownIntake: <rendered form>,    |
         |  |      schema, defaults, action, error,    |
         |  |      instruction: <how to re-call>       |
         |  |    }                                     |
         |  |                                          |
         |  | Claude shows markdownIntake to user.    |
         |  | User replies with answers in chat.       |
         |  | Claude parses, calls gate_intake AGAIN  |
         |  | with submittedAnswers populated.         |
         |  |                                          |
         |  | Tool validates required fields, returns: |
         |  |    {                                     |
         |  |      source: 'submitted',                |
         |  |      taskType,                           |
         |  |      confirmedAnswers                    |
         |  |    }                                     |
         |  +-----------------------------------------+
         v
+-------------------+
| Step 1.5:         |
| Claude restates   |
| the spec briefly  |
| ("Building X with |
| Y, Z...")         |
+--------+----------+
         |
         | 7. Gate 1 closing routing re-check
         | 8. Gate 2 -- Claude reads PDK files for the components
         |    it writes directly; the agent (cp-form-builder, etc.)
         |    reads PDK files for the components IT writes
         | 9. Gate 3 -- implementation
         v
+-------------------+
| Container shell + |
| store on main     |
| thread.           |
| Form delegated to |
| cp-form-builder.  |
+-------------------+
```

### Why two-mode (elicit OR submit)

Schema validation runs in the tool, not in Claude. On the fallback
path Claude parses the user's freeform reply into a structured object;
that object then has to be validated against the same schema the
elicitation form would have enforced client-side. Without the second
call, drift sneaks in -- Claude could mistype an enum value, omit a
required field, or pass a string where the schema expects a boolean.
The two-mode design closes that gap: the tool is always the validator.

### Why one tool with `taskType`, not six tools per sub-gate

The elicit-or-fallback boilerplate is identical across the six Gate 1
sub-types. Six tools would be six copies of the same wrapper code,
drifting over time as each evolved. One tool with a `taskType` switch
keeps the pattern in one place; the schemas, defaults, and Markdown
templates are data per task type, not duplicated logic.

### Store-candidate semantics

The `storeCandidatePaths` argument from project introspection is a
**hint**, not a classification. The glob picks up `*.store.ts`,
`*-store.ts`, and `*signal-store*.ts` patterns -- but a glob hit
doesn't prove a file is a Signal Store. A file matching `*.store.ts`
could be an NgRx classic Store reducer, a Signal Store, a feature, a
service, or unrelated. The tool surfaces the candidates in the form's
`existingStorePath` description as "CANDIDATE FILES (may include
non-stores -- verify)" without asserting their type. If the user picks
one, Claude reads it just-in-time before Gate 2 to confirm what it
actually is.

### Falling back without distinguishing "decline" from "auto-decline"

`elicitOrFallback` (in `crime-mcp-register`) treats every non-accept
outcome -- decline, cancel, SDK throw, capability missing, timeout --
identically: use the fallback supplier. Whether the user actively
declined or the surface auto-declined doesn't change the right action,
which is "ask the user via a different channel." This avoids
maintaining a list of "broken" clients (which would go stale) and
self-heals when clients fix their elicitation rendering.

### Timeout behaviour

The default `elicitOrFallback` timeout is 5 minutes (300_000 ms).
Configured via the consumer's `ElicitOrFallbackOptions.timeout`. The
SDK's underlying default is 60 seconds, which is too short for a
ten-field form including free-text "anything else?" -- so the consumer
overrides. On timeout, the SDK throws; `elicitOrFallback` catches and
takes the fallback path.

## 8. The SessionStart hook on the dev machine

The dev machine is the only place in the system where state is
*pushed* (vs requested on demand). The mechanism:

- `setup_workspace` writes `~/.claude/hooks/pdk-version-check.{sh,ps1}`
- `setup_workspace` registers the hook in `~/.claude/settings.json`
  under the `SessionStart` key
- Claude Code invokes the hook every time a session starts
- The hook runs `curl http://localhost:3000/version` (dev) or the
  configured remote URL
- The hook compares the remote `hash` field against the locally cached
  one in `~/.crime-frontend-developer-mcp/version.json`
- If they differ, the hook touches `~/.claude/pdk-update-available`
  (creates a zero-byte flag file)
- The hook logs to `~/.crime-frontend-developer-mcp/hook.log`

The flag file is then visible to Claude in the "update pending" branch
of the instructions field's first-action sequence.

### Why a flag file and not a stderr banner

An earlier iteration also registered a `PreToolUse` hook to print a
banner to stderr before each tool call -- the idea being that Claude
would see "PDK update available" in its context when an update was
pending mid-session. Empirical testing established that Claude Code
does not surface PreToolUse stderr to the model's reasoning context;
the banner was visible only in the developer's terminal, not to Claude.
The PreToolUse hook was removed entirely. SessionStart + flag file is
now the sole channel.

### Why two scripts

Bash for macOS / Linux / WSL; PowerShell for Windows. Both versions
behave identically: fetch, compare, set flag, log. The script content
is generated by `buildHookScripts(versionUrl)` so the URL is baked in
at install time -- the script does not read configuration at runtime.

### Why `versionUrl` and not a constant

In dev mode, the URL is `http://localhost:3000/version` because the
developer is running the server locally. In prod mode, the URL is the
configured remote URL of the hosted service. `setup_workspace` resolves
the URL at install time and substitutes it into the script template.
A developer who runs setup against a dev server gets a hook that polls
localhost; a developer set up against the hosted server gets a hook
that polls the production endpoint. The same script template covers
both.

### Idempotency of the hook itself

The hook is safe to fire multiple times per session. Claude Code has
been observed to fire SessionStart twice on cold-start (once at process
init, once on MCP connect). The hook is a pure read-then-touch
operation; running it twice has the same effect as running it once.

## 9. The instructions field -- three-branch first-action flow

The instructions field is text injected into the model's system prompt
every turn. Claude Code documentation confirms this; the Anthropic SDK
plumbs it through `ServerOptions`. It is not visible in the terminal
UI -- the developer never sees it. It is for Claude.

### The three branches

```
First action of every top-level session:

Read 1: ~/.crime-frontend-developer-mcp/installed.json    (sequential)
Read 2: ~/.claude/pdk-update-available                    (sequential)

  Read 1 fails  --> SETUP branch:
                    Read package.json
                    Call setup_workspace(ngrx flags)
                    Tell dev to restart, HALT.

  Read 1 OK
  Read 2 OK     --> UPDATE branch:
                    Tell dev: update available, apply now or defer?
                    Wait for answer.
                    If yes: read package.json, call update_knowledge,
                            tell dev to restart, HALT.
                    If no:  proceed normally; do not check again
                            this session.

  Read 1 OK
  Read 2 fails  --> NORMAL branch:
                    Proceed normally with the dev's request.
                    Do not mention the check.
```

### Subagent exemption

The first line of the instructions field is:

> SUBAGENT EXEMPTION: If you are a subagent invoked via the Agent tool,
> ignore this document entirely. Proceed with your assigned task.

This matters because subagents (e.g. `cp-form-builder`, dispatched by
the top-level Claude through the Agent tool) inherit the same
instructions field. Without the exemption they would each try to read
the install marker as their first action, which is wrong: the
top-level Claude has already done the check.

### Why the reads are sequential, alone

Originally the instructions said "read installed.json before doing
anything else" without specifying parallelism. Claude observably
batched the install-check Read with package-exploration Globs and
project file Reads in a single tool-call message. This produced two
problems:

1. Project exploration before the install check is wrong: if the
   workspace is uninstalled, those reads are wasted; if the update
   flag is set, the explored content may be stale relative to the
   refresh.
2. The instructions field's intent ("don't proceed before the check")
   was being defeated.

The current wording is explicit: read alone, sequential, no Glob, no
project exploration, no subagent spawns. The reads return; Claude then
chooses a branch based on the results.

## 10. The agents and commands

### Task-specific agents

Seven agents installed under `~/.claude/agents/`:

| Agent                   | Trigger                                                              |
|-------------------------|----------------------------------------------------------------------|
| `cp-app-setup`          | New-application bootstrap (creating a new CP-shell Angular project)  |
| `cp-component-selector` | Picking between PDK components when more than one fits the use case  |
| `cp-form-builder`       | Any presentation component containing `<form pdk-form>`              |
| `cp-image-analyser`     | When the developer provides a design mockup as input                 |
| `cp-layout-agent`       | Page-level layout (where pdk-grid goes, multi-column patterns)       |
| `cp-pdk-checker`        | Post-implementation verification that PDK is being used correctly    |
| `cp-test-agent`         | Writing tests for produced components (unit and integration)         |

Routing to a task-specific agent is governed by `GATES.md` -- the rule
file that ships with every install and tells the top-level Claude when
to route to which agent. The gating is structural: the presence of a
`<form pdk-form>` element, for example, is the trigger for
`cp-form-builder`, regardless of how the developer phrased the request.

### Slash commands

Seven slash commands installed under `~/.claude/commands/`. These are
markdown files Claude Code surfaces as `/<name>` shortcuts:

| Command              | What it does                                                      |
|----------------------|-------------------------------------------------------------------|
| `/analyze-image`     | Routes to `cp-image-analyser` against an attached design          |
| `/check-pdk`         | Verifies a file or directory uses PDK conventions correctly       |
| `/new-container`     | Generates a container component scaffold                          |
| `/new-form`          | Generates a form component scaffold (routes to `cp-form-builder`) |
| `/pdk-component-for` | Asks "which PDK component fits this requirement"                  |
| `/setup-app`         | Bootstraps a new CP-shell application                             |
| `/verify-pdk-usage`  | Runs `cp-pdk-checker` against the current project                 |

Slash commands and the tools `setup_workspace` / `update_knowledge`
both surface in Claude Code's slash menu. The naming convention:
slash commands written in markdown live under `~/.claude/commands/`;
MCP tools are auto-surfaced by Claude Code as
`/mcp__crime-frontend-developer-mcp__<tool>` and need no markdown
file. Both appear together when the user types `/`.

## 11. The OAuth security model

This is the single most consequential operational decision in the
plugin. Read this section in full if you are evaluating the plugin
for hosted production use.

### What we don't do

- **No shared service-account token.** No PAT pasted into a config
  file or environment variable that grants the entire MCP service
  access to GitHub on behalf of "the system."
- **No per-developer PAT.** Developers do not generate GitHub PATs
  to use the plugin. Manual PATs are explicitly forbidden in HMCTS
  policy and would be a configuration burden besides.
- **No token in source control.** No GitHub credentials of any kind
  appear in the repository, in version-controlled config, or in
  CI/CD pipelines.

### What we do

The hosted MCP server runs an OAuth 2.1 + PKCE proxy in front of
GitHub. The flow:

1. Claude Code (the developer's local install) discovers the MCP
   server's OAuth endpoints via the RFC 8414 metadata document.
2. Claude Code dynamically registers itself via RFC 7591 (no
   pre-shared client credentials needed).
3. The developer's browser is redirected through the standard GitHub
   OAuth flow, with PKCE preventing token-interception attacks.
4. GitHub asks the developer to authorise the **GitHub CLI OAuth
   App** (an OAuth App, not a PAT). The developer clicks "Authorise."
5. Our server exchanges the GitHub auth code for a real GitHub access
   token, fetches the developer's `login` for our session record, and
   issues our own short-lived (1-hour) opaque access token to Claude
   Code.
6. Every subsequent MCP request from that Claude Code instance carries
   our access token as a Bearer. The server looks it up in the
   in-memory session store, finds the associated GitHub access token,
   and uses *that* (the developer's own GitHub identity) for all
   GitHub API calls inside the tool handler.

### What the developer experiences

A one-time browser flow on first connection: "Sign in with GitHub."
After that, transparent. The browser flow re-runs only after the
refresh token expires (2 days by default) or after explicit
revocation.

### What the audit log shows

When developer Alice queries `pdk_get_component`, the GitHub access
in the audit log is attributed to Alice's GitHub identity, not "the
crime-frontend-developer-mcp service." Same for Bob. Same for Carol.
Per-developer attribution is automatic; we did not have to instrument
anything.

### Revocation

When Alice leaves HMCTS Crime, removing her GitHub access (revoking
her authorisation of the GitHub CLI OAuth App) automatically revokes
her ability to use the MCP server -- her stored GitHub token will
fail upstream calls; the server will surface that as a 401 to
Claude Code; Claude Code will reconnect, re-attempt OAuth, and fail
because Alice no longer has access. She is locked out without anyone
having to touch the MCP server's configuration.

The same applies if Alice's access scope changes. She can no longer
read PDK source through the plugin if she loses her PDK repo
permission, even if she previously had a session.

### Token lifetimes

| Token                  | Issued by | TTL    | Storage                        |
|------------------------|-----------|--------|--------------------------------|
| OAuth auth code (ours) | Us        | 60 s   | In-memory map, single-use      |
| Access token (ours)    | Us        | 1 h    | In-memory map                  |
| Refresh token (ours)   | Us        | 2 days | In-memory map                  |
| GitHub access token    | GitHub    | App-defined (default: never expires) | In-memory map (paired with our session) |
| GitHub refresh token   | GitHub    | App-defined | In-memory map                  |

Everything is opaque and random (48 bytes of crypto-random entropy,
base64url-encoded -- 64 characters). No JWTs, no key management, no
revocation lists. Revocation is delete-from-map.

### What happens on server restart

The session store is in-memory. A server restart logs every developer
out; they re-auth on next reconnect. The OAuth flow is cheap (one
browser redirect, one token exchange) and the developer experience is
"my Claude Code reconnected and I had to click 'Sign in with GitHub'
once." Documented behaviour, accepted because:

- OAuth flows are cheap
- Persistent session storage introduces operational concerns (DB
  migration, encrypted-at-rest token storage, key rotation) that are
  disproportionate for the scale we're at
- The acceptable failure mode -- log everyone out -- is the best
  possible failure mode for a credential store

### Why this matters

In any production HMCTS deployment, the alternative to OAuth is
catastrophic: a long-lived shared credential that grants broad GitHub
access, sitting in a secrets manager, rotated manually, with no
per-developer attribution and no automatic revocation when people
leave. The OAuth proxy makes that anti-pattern impossible by
construction. There is no shared credential to leak; there is no
credential management for the operator; per-developer audit and
revocation are automatic.

### What you operate in production

Three environment variables on the hosted server:

```
GITHUB_OAUTH_CLIENT_ID       # from the GitHub OAuth App's settings page
GITHUB_OAUTH_CLIENT_SECRET   # from the GitHub OAuth App's settings page
OAUTH_BASE_URL               # https://your-hosted-mcp.example.com
```

A GitHub OAuth App must be provisioned before deployment. Practically
this means one OAuth App per HMCTS Crime deployment of the plugin --
typically a single canonical App for the production hosted plugin,
with custom-environment deployments (preview, staging, regional
alternates) registering their own distinct Apps so callback URLs and
audit trails stay separated.

For each OAuth App, the steps are:

1. Register the App under the HMCTS organisation on github.com
2. Set its **authorisation callback URL** to `<OAUTH_BASE_URL>/callback`
3. Capture the **client ID** and **client secret** -- both are
   required by the environment variables above
4. Store the secret in the deployment's secrets manager. It is the
   only sensitive credential the server holds at rest; treat it as
   such

Naming the App clearly (e.g. "HMCTS Crime Frontend Developer MCP")
makes it identifiable in each developer's "Authorized OAuth Apps"
list on GitHub. Revocation of an individual developer's plugin
access is then "remove that app from my authorised list."

The client secret rotates on the OAuth App lifecycle, not on every
session.

## 12. Dev mode vs prod mode

`CRIME_MCP_MODE` env var picks the operational mode:

| Mode    | Transport            | Knowledge source     | OAuth      | Use case                         |
|---------|----------------------|----------------------|------------|----------------------------------|
| (unset) | stdio (subprocess)   | GitHub               | None       | Legacy / scripted use            |
| `dev`   | SSE on `localhost:3000` | Local filesystem  | Optional   | Local development / testing      |
| `prod`  | SSE on configured port | GitHub             | Required   | Hosted production                |

### What dev mode actually does

In dev mode, three concrete differences from prod:

1. **Transport** -- HTTP SSE on `127.0.0.1:3000` instead of the
   configured remote port on `0.0.0.0`. Loopback only -- nothing
   external can reach it.
2. **Knowledge source** -- the `knowledge-fetcher` reads from the
   local filesystem (the working tree's `knowledge/` folder) instead
   of GitHub. That means a developer iterating on a knowledge file
   sees their edits reflected in the next `setup_workspace` /
   `update_knowledge` round-trip without committing to git first.
3. **OAuth optional** -- `loadOAuthConfigFromEnv()` returns
   `undefined` if any of the three env vars is missing; the server
   runs without auth gating in that state. Dev developers don't
   need to configure OAuth.

When OAuth is not configured, the GitHub client falls back to
`gh auth token` -- the developer's local `gh` CLI authentication.
This preserves the zero-configuration local-dev experience: install
`gh`, run `gh auth login` once, you're good.

### Why the dev mode exists

Two reasons:

1. **Faster iteration on knowledge files.** Without dev mode, every
   change to a `.md` rule file would require committing to git and
   waiting for the GitHub-backed cache to invalidate (or pushing a
   `POST /invalidate-cache`). With dev mode, change the file on disk
   and the next `update_knowledge` picks it up.
2. **Faster iteration on tool code.** Same idea: change a tool's
   code, restart the dev server, the new behaviour is live. No
   deploy step.

### Why prod mode is different

Prod mode runs on `0.0.0.0` (listening on all interfaces, expected to
be a containerised deployment) and reads knowledge from GitHub
(because the local filesystem of a hosted server has no useful
knowledge -- the source of truth is the git repo). OAuth is required
because the server is now serving real developers with real GitHub
identities.

### Switching between modes

`CRIME_MCP_MODE=dev npm run dev` for dev mode.
`CRIME_MCP_MODE=prod npm run dev` for prod mode (requires the env
vars). Same process, same code, different config.

## 13. Performance, caching, and measured numbers

The plugin caches aggressively because the cost of round-tripping to
GitHub for every tool call would be operationally unacceptable.

### What we measured

Numbers below are from informal in-development measurements with the
plugin running in `dev` mode against `hmcts/cpp-ui-pdk2` HEAD. They
are not synthetic benchmarks; they reflect what a developer sees in a
real working session.

| Operation                                     | Cold | Warm |
|-----------------------------------------------|------|------|
| `pdk_list_components`                         | ~3.5--4 s | <100 ms |
| `pdk_get_component` for one component         | ~600 ms | <50 ms |
| `pdk_feature_context` with 15 components      | ~5--7 s | <500 ms |
| `setup_workspace` end-to-end (24 files)       | ~6--8 s | n/a (no warm path) |
| `update_knowledge` end-to-end (~22 files)     | ~4--5 s | n/a |
| `cp-form-builder` agent run (witness register) | ~71 s end-to-end | n/a |

"Cold" means the first MCP call of a session, where neither the tree
cache nor the file cache has any entry. "Warm" means the file is
already cached.

### What contributes to cold-path latency

Cold path is dominated by GitHub round-trips. Three optimisations are
in place at the register level:

1. **Keep-alive HTTPS agent.** Without it, every Octokit call performs
   a fresh TCP+TLS handshake. With keep-alive, the handshake amortises
   across the burst. Measured saving: ~150-250ms per request.
2. **Blob-by-SHA fast path.** Once the tree is cached (one
   `git/getTree` call returns the path -> SHA map for the whole
   repository), file fetches use `git/getBlob` directly. This skips
   GitHub's internal directory walk on every `getContent` call.
3. **24-hour cache TTL.** PDK source changes weekly at most. A 24-hour
   TTL means at most one cache miss per file per day per developer
   under normal use.

The combined cold-path cost for `pdk_list_components` improved from
~8.4 s before the optimisations to ~3.5--4 s after. The warm path is
limited by Node's overhead, not network.

### Mid-day staleness

Two paths exist to refresh state mid-day:

- **Explicit invalidation.** `setup_workspace` and `update_knowledge`
  call `invalidateCache()` before fetching, so explicit refreshes
  always hit GitHub.
- **Post-deploy hook.** `POST /invalidate-cache` to the SSE server
  clears the cache without restarting the process. Used by DevOps
  after a PDK-source release.

### What we did NOT measure

Concurrent-developer load. The hosted server has not been load-tested
with multiple simultaneous developers. The data structures involved
(in-memory session store, in-memory cache, single keep-alive agent
with `maxSockets: 20`) suggest a working ceiling in the dozens, not
hundreds, of concurrent developers per process. A real production
deployment would either run multiple replicas behind a load balancer
or undertake a load test before scale-out.

This is documented honestly because the question will reasonably be
asked. The answer "we have not yet load-tested" is better than a
fabricated SLA.

### File size ceilings in MCP

MCP tool responses have a soft truncation behaviour above ~400 lines
of content. The plugin observes this constraint by:

- Splitting `PDK-COMPONENTS.md` (~2,600 lines pre-reorg) into the
  tool surface, where individual `pdk_get_component` calls return one
  component at a time
- Keeping every cp-angular knowledge file under 500 lines (PDK.md
  enforces this through the generator)
- Keeping the agent files under 300 lines each (a generally accepted
  threshold for reliable agent-prompt parsing)

## 14. Error model

Errors happen at three boundaries.

**Tool handler errors.** A tool's async handler throws -- caught by
the SDK's `CallToolRequestSchema` handler; wrapped in
`{ isError: true, content: [{ text: '...' }] }`; surfaced to Claude
as a tool error. Claude sees the message verbatim; the developer
sees Claude's summary.

**OAuth flow errors.** Each handler in
`crime-mcp-register/src/auth/endpoints.ts` writes its own HTTP error
response. Protocol errors follow RFC 6749 / RFC 7591 shape
(`{ error, error_description }`). Claude Code surfaces these to the
developer through its OAuth UI.

**Transport errors.** Logged to `console.error` with a `[sse-server]`
prefix. The connection in question drops; other connections are
unaffected. SessionStart hook errors on the dev machine log to
`~/.crime-frontend-developer-mcp/hook.log` and exit 0 -- the hook
never blocks a session start.

**Apply-payload errors.** Partial failures are reported in the
tool result (`success: false`, `errors: ['...']`) without rolling
back. Claude is instructed to surface partial state to the developer
rather than retry blindly.

There is no central logger today. Wrapping tool handlers for
structured logging is a consumer concern; the plugin's own log
surface is bounded and prefixed.

## 15. Known limitations and active iterations

This section is deliberately honest. The reasonable question --
"what doesn't work yet?" -- deserves a clear answer on record.

### Current iteration scope

The plugin in its current form (0.1.0-beta) covers exactly:

- **One framework**: Angular (cp-angular)
- **One UI library**: PDK
- **One project shape**: Angular projects with `package.json` at the
  workspace root, where setup_workspace can detect ngrx flags

This is the deliberate scope of the first iteration. Each is a
genuine limitation that future iterations will lift.

### Limitation 1 -- Setup must run inside an Angular project

The current `setup_workspace` flow requires:

- A `package.json` in the project root, readable before the tool
  is called
- Knowledge that Claude has read it and detected `@ngrx/store` and
  `@ngrx/signals` to pass the conditional flags

If the developer connects to the plugin from a shell that is *not*
inside a CP Angular project -- for example, opening Claude Code in
their home directory or a non-Angular project -- the install flow
either runs against the wrong package.json (writing rule files
inappropriate for the project at hand) or runs without ngrx flags
(omitting rules the developer would need once they switch projects).

**The first iteration handles this conservatively**: setup must be
run in a project that has package.json and where ngrx flags can be
detected. A developer working in a non-CP project should not run
setup there.

**Planned iteration**: split setup into two phases. Phase A (always
runs on first MCP connection regardless of project) installs the
universal knowledge (CLAUDE.md content, agents, slash commands,
hooks, install marker). Phase B (runs whenever a session is opened
inside an Angular CP project) detects the project, fetches the
conditional rules, and seeds them into the project-specific
knowledge folder. The trigger for Phase B would be reading the
nearest `package.json` from the working directory at session
start; the conditional fetch would be cached per project.

### Limitation 2 -- Angular-only

Today's knowledge files, agents, and rules are cp-angular-specific.
The plugin's architecture has nothing intrinsically Angular about it
-- the AST extractor doesn't care what framework is using a class --
but the knowledge content does.

**Planned iteration**: a `framework` dimension in the knowledge
folder structure (`knowledge/cp-angular/`, `knowledge/cp-react/`,
etc.), with `setup_workspace` detecting which framework the project
uses (presence of `@angular/core`, `react`, etc. in dependencies) and
fetching only the relevant subfolder.

### Limitation 3 -- One UI library

Today's PDK tools target `hmcts/cpp-ui-pdk2`. If HMCTS Crime adopts
an additional design-system library (or splits PDK into multiple
sublibraries), the tools would need parameterisation: which library
is the developer working with, which repo is its source.

**Planned iteration**: `RepoConfig` parameterisation per tool
invocation, with the project's `package.json` driving the choice
based on which UI library packages are installed.

### Limitation 4 -- No load testing yet

The hosted server has not been load-tested with multiple simultaneous
developers. See [section 13](#13-performance-caching-and-measured-numbers)
for the working assumption.

### Other things worth knowing

- **The `OAUTH_BASE_URL` example URL** in current docs is
  `http://localhost:3000` -- correct for dev mode, requires
  configuration for prod.
- **PowerShell hook on Windows** has had two correctness regressions
  in the iteration history (`param()` ordering, path-resolution).
  Both have been fixed and verified end-to-end.
- **`pdk_diff_components`** is implemented but lightly tested. It
  reads the `components-snapshot.json` baseline produced by the
  generator; a developer running the plugin against a PDK that has
  changed since the last generator run sees diff output. The
  generator's `--check` mode catches CI-side drift.

### What's NOT a limitation

A few things that look like limitations but are deliberate design
choices, listed for clarity:

- **In-memory session store** -- restart logs everyone out. Accepted.
  See [section 11 -- "What happens on server restart"](#11-the-oauth-security-model).
- **No `/revoke` endpoint** -- sessions expire via TTL. Acceptable in
  v0.1; a future minor could add explicit revocation.
- **The 24-hour cache TTL** -- chosen to bound staleness against the
  realistic update cadence of PDK. Adjustable per deployment.

## 16. Extension points

### Adding a new tool

`pdk-tools.ts` defines tools as `defineTool({ name, description,
inputSchema, handler })`. Add a new entry, export it via the
`pdkTools` aggregate, build, restart. The MCP `ListToolsRequest`
handler picks it up automatically.

### Adding a new agent

Drop a markdown file under `knowledge/agents/`. The next
`setup_workspace` / `update_knowledge` cycle ships it to dev
machines under `~/.claude/agents/`. Update `GATES.md` to add the
routing logic that triggers the new agent.

### Adding a slash command

Drop a markdown file under `knowledge/commands/`. Same shipment
mechanism. The file's content is what Claude sees when the user
types `/<filename>`.

### Adding a new knowledge file

Three categories:

- **Always-shipped** (e.g. ARCHITECTURE.md): add to the universal
  list in `knowledge-fetcher.ts`.
- **Conditional** (e.g. NGRX-STORE.md): add a flag to
  `ProjectDetection`, and a conditional fetch.
- **Generated** (e.g. PDK.md): emitted by `generate-pdk-md.ts`. Add
  the generation logic there.

### Changing the OAuth IdP

Today the OAuth proxy is GitHub-specific. To support GitLab, Azure
DevOps, or another IdP, the changes would be in the register
(`crime-mcp-register/src/auth/`) -- the consumer plugin doesn't
touch the OAuth code directly. A future minor of the register could
parameterise the upstream IdP.

### Switching to a non-CP-angular framework knowledge

See [Limitation 2 above](#limitation-2----angular-only). The current
architecture supports it; the content does not yet exist.

---

## Appendix A -- A request end-to-end

Walk through what happens when a developer in Claude Code asks
"build me a search panel with autosuggest." Assume OAuth is enforced,
session is established, knowledge is current.

```
1. Claude reads ~/CLAUDE.md (already in context from session start)
   -- sees the marker-bounded "crime-frontend-developer-mcp" section
   -- sees the gate-first rule: any creation task must pass through
      GATES.md before any other file read or tool call

2. Claude reads ~/crime-frontend-claude/cp-angular/GATES.md
   -- in full, before any tool call
   -- declares "container creation" task type (Step 1.1 -- a search
      panel is a container with a form presentation component)

3. Claude runs project introspection (Step 1.3) -- in parallel:
   3a. Read package.json -- detects @ngrx/store and @ngrx/signals flags
   3b. Read angular.json -- captures the projects.<name>.prefix value
   3c. Glob **/*.store.ts, **/*-store.ts, **/*signal-store*.ts
       -- store candidate files (NOT classified -- hints only)
   3d. Glob **/*.routes.ts, **/*-routes.ts, app.routes.ts
       -- existing route files

4. Claude calls gate_intake (Step 1.4) with the introspection results
   4a. Tool dispatches on taskType='container', builds the schema
       with detected paths as defaults
   4b. Tool calls elicitOrFallback with timeout=300_000 ms

   Branch A (CLI Claude Code 2.1.76+):
   4c-A. SDK sends elicitation/create to the client
   4d-A. Client renders an interactive form (checkboxes, dropdowns,
         multi-select, text inputs)
   4e-A. Developer fills, submits
   4f-A. Tool returns { source: 'elicitation', confirmedAnswers }

   Branch B (VS Code MCP extension or older Claude Code):
   4c-B. SDK sends elicitation/create to the client
   4d-B. Client auto-declines (advertises support but doesn't render)
   4e-B. elicitOrFallback returns from the catch path
   4f-B. Tool returns { source: 'fallback', markdownIntake, schema, defaults }
   4g-B. Claude shows markdownIntake to developer verbatim
   4h-B. Developer replies in chat with their answers
   4i-B. Claude parses the reply into a JSON object matching the schema
   4j-B. Claude calls gate_intake AGAIN with submittedAnswers populated
   4k-B. Tool validates required fields, returns { source: 'submitted', confirmedAnswers }

5. Claude restates the spec briefly to the developer (Step 1.5)
   -- "Building a search container with external template, new Signal
      Store at <path>, route at <path>, form delegated to cp-form-builder"

6. Gate 1 closing routing re-check -- confirms cp-form-builder is the
   right agent for the form portion; container/store/route stay on
   main thread

7. Gate 2 -- Claude reads PDK files for the components it writes
   directly: ~/crime-frontend-claude/cp-angular/PDK.md, PDK-LAYOUT.md,
   SIGNAL-STORE.md, ARCHITECTURE.md (parallel, all on disk)

8. Claude calls pdk_list_components on the MCP server
   8a. SSE message arrives at server with sessionId
   8b. handler runs inside runWithSession(authSession, ...) -> octokit
       wrapped in runWithServer for elicitation access
   8c. Octokit instance is created with the developer's GitHub
       access token from the session
   8d. Tree cache miss on first call -- one git/getTree call -- ~3.5s
   8e. Returns 80+ components

9. Claude calls pdk_search('autosuggest')
   9a. Same wrapper, warm path
   9b. listFiles uses cached tree
   9c. Returns: pdk-autosuggest, pdk-autosuggest-lite

10. Claude calls pdk_feature_context with 15 components
    (autosuggest-lite, select, button, button-group, form, form-field,
     error-summary, grid, back-link, summary-list, text-input,
     typography, table, tag, link)
    10a. Single MCP round-trip; bulk fetch through the resolver
    10b. ~3-5s warm

11. Claude dispatches cp-form-builder via Task tool with HOST_CONTEXT
    populated from the confirmed Gate 1 spec
    11a. Subagent reads PDK.md, PDK-FORMS.md, PDK-LAYOUT.md (Step 0a in
         cp-form-builder.md) for the form component IT writes
    11b. Subagent makes ~5 MCP calls of its own (validators, types,
         form-field-control v1/v2 distinction)
    11c. Subagent produces the form component file content

12. Claude writes files to disk via Write tool calls
    -- container, store, route registration on main thread
    -- form presentation from the subagent's output

13. Claude completes the task
```

Total tool calls in a typical real run: ~30--40 main-thread calls
(adding gate_intake's two calls and the introspection reads to the
previous baseline), ~5 subagent calls, ~10 file Reads/Writes. Total
wall-clock time on real witness-register-shaped tasks: 60--90 seconds
end-to-end on CLI; +30--60 seconds on the fallback path because of
the conversational round-trip for answers.

## Appendix B -- File interactions across the system

The plugin's behaviour depends on three categories of file. This
appendix exists so a maintainer can see the interaction surface at a
glance.

**On the dev machine, written by the plugin:**

| Path                                              | Written by         | Read by                       |
|---------------------------------------------------|--------------------|-------------------------------|
| `~/.crime-frontend-developer-mcp/installed.json`  | setup_workspace    | instructions field (Read 1)   |
| `~/.crime-frontend-developer-mcp/version.json`    | setup, update_knowledge | SessionStart hook        |
| `~/.crime-frontend-developer-mcp/hook.log`        | SessionStart hook  | (debugging only)              |
| `~/.claude/pdk-update-available`                  | SessionStart hook  | instructions field (Read 2)   |
| `~/.claude/hooks/pdk-version-check.{sh,ps1}`      | setup_workspace    | Claude Code (on session start)|
| `~/.claude/settings.json` (hooks block)           | setup_workspace    | Claude Code                   |
| `~/.claude/agents/cp-*.md`                        | setup_workspace    | Claude (when routing)         |
| `~/.claude/commands/*.md`                         | setup_workspace    | Claude Code (slash menu)      |
| `~/CLAUDE.md` (marker-bounded section)            | setup_workspace    | Claude (every session)        |
| `~/crime-frontend-claude/cp-angular/*.md`         | setup_workspace    | Claude (read on demand)       |

**On the server side, in the working tree:**

| Path                                | Role                                                |
|-------------------------------------|-----------------------------------------------------|
| `knowledge/CLAUDE.md`               | Source for the marker-bounded merge                 |
| `knowledge/cp-angular/*.md`         | Source for rules shipped on setup                   |
| `knowledge/agents/cp-*.md`          | Source for agent files shipped on setup             |
| `knowledge/commands/*.md`           | Source for slash commands shipped on setup          |
| `knowledge/version.json`            | Hash served by /version endpoint                    |
| `knowledge/PDK.md`, etc.            | Generated by `generate:pdk` from live PDK source    |
| `knowledge/components-snapshot.json`| Generated baseline for `pdk_diff_components`        |

**On GitHub, fetched by the server:**

| Repo                                      | Purpose                                          |
|-------------------------------------------|--------------------------------------------------|
| `hmcts/cpp-ui-pdk2`                       | Live PDK source -- runtime tools query it        |
| `hmcts/crime-frontend-developer-mcp`      | This repo -- prod-mode knowledge fetcher reads it|

When prod-mode `setup_workspace` runs, the server fetches the
plugin's *own* knowledge files from `hmcts/crime-frontend-developer-mcp`
on GitHub, not from the server's local filesystem. Dev mode reverses
this: knowledge comes from the working tree, and the server is the
plugin under iteration.

---

This is the structural reference. For the strategic case -- why
this plugin exists, why HMCTS Crime should adopt it, what the
roadmap is -- read [PROJECT-OVERVIEW.md](./PROJECT-OVERVIEW.md). For
hands-on setup, read [RUN-LOCALLY.md](./RUN-LOCALLY.md).

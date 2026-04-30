# Project Overview -- `@hmcts/crime-frontend-developer-mcp`

This document explains what `@hmcts/crime-frontend-developer-mcp` is,
what problem it solves, and why HMCTS Crime should adopt it. It is the
case-for-the-plugin document.

For the technical structure (every tool, every file, every flow), read
[ARCHITECTURE.md](./ARCHITECTURE.md). For hands-on local setup, read
[RUN-LOCALLY.md](./RUN-LOCALLY.md). To see the plugin produce a
real feature end-to-end, work through
[EXERCISE-WITNESS-REGISTER.md](./EXERCISE-WITNESS-REGISTER.md).

## Contents

1. [The problem this solves](#1-the-problem-this-solves)
2. [What this plugin does](#2-what-this-plugin-does)
3. [Why this matters strategically](#3-why-this-matters-strategically)
4. [The OAuth security position](#4-the-oauth-security-position)
5. [The AST extraction pipeline -- our defining technical claim](#5-the-ast-extraction-pipeline----our-defining-technical-claim)
6. [The knowledge update lifecycle](#6-the-knowledge-update-lifecycle)
7. [The dev-machine seeding model](#7-the-dev-machine-seeding-model)
8. [Self-contained, no third-party plugins](#8-self-contained-no-third-party-plugins)
9. [Concrete proof point: the witness register exercise](#9-concrete-proof-point-the-witness-register-exercise)
10. [Iteration roadmap](#10-iteration-roadmap)
11. [Operational requirements](#11-operational-requirements)
12. [Honest limitations](#12-honest-limitations)
13. [The decision in front of HMCTS](#13-the-decision-in-front-of-hmcts)

---

## 1. The problem this solves

HMCTS Crime Frontend developers using Claude Code today face a
recurring correctness problem when building UI work against the CP
Platform Design Kit (`hmcts/cpp-ui-pdk2`).

The model's training data was current up to a point in time. PDK
evolves continuously: new components, renamed validators, changed
input shapes, new const-array exports, retired patterns. The longer
the gap between training cut-off and the current PDK source, the
more often Claude produces code that compiles against
"a-PDK-that-existed-in-2024" but not against the PDK the developer
is actually using.

The failure mode is not "Claude doesn't know about PDK." The failure
mode is "Claude knows about a *previous version* of PDK and can't
tell when it's wrong." Concretely, in pre-plugin testing:

- The model invented validator names that don't exist in current PDK
  (`PdkValidators.email` -- the real name is
  `PdkTextInputValidators.email`)
- It used selectors that have been renamed
  (`pdk-input` for what is now `pdk-text-input`)
- It imported components from paths that no longer exist
- It assumed `@Input()` signatures that have since become signal
  inputs
- It put bare props on components that now require attribute aliases

A developer who is themselves expert in PDK catches these. A developer
new to PDK does not, and ships subtle bugs that only surface in
QA -- if they surface at all.

The cost is not a single bug. The cost is the *trust gap*. Every
piece of UI code Claude produces has to be reviewed against PDK
manually. The productivity multiplier from using the model is gated
by the time the senior developer spends auditing every output for
"is this an actual PDK pattern, or is this a hallucination of one?"

## 2. What this plugin does

In one sentence: it removes the trust gap by making PDK part of
Claude's context every turn, sourced live from the canonical PDK
repository.

In detail:

**Eighteen MCP tools surface every fact about PDK and capture every
Gate 1 spec.** Sixteen of them query the live PDK source -- when
Claude needs to know about a component, validator, type, template, or
example, it queries the live source through the plugin instead of
relying on training data. The query path is: GitHub source -> AST
extraction -> structured response -> Claude's context. There is no
curated cache of "what we think PDK looks like" -- the source is the
source. The remaining two are the structured intake tools: `gate_intake`
asks the developer Gate 1's questions for the declared task type via
the MCP elicitation protocol (Claude Code 2.1.76+) -- a real form on
clients that render it, a Markdown intake on clients that don't --
and `_test_elicitation` is a diagnostic that exercises the elicitation
primitive end-to-end so a developer can verify their client environment.

**A knowledge base seeds the developer's machine.** On first connection
to the plugin, `setup_workspace` writes ~24 files to the developer's
home directory. The shipped content falls into two distinct categories.

The rule files (architecture, gates, routing, signals, forms, layout)
are deliberately *orientation only*. They tell Claude HOW to think
about the codebase -- the architectural patterns, the gates that
route work to the right agent, the routing conventions, the
signal-vs-store decision rules, the layout primitives -- but they do
NOT contain a frozen catalogue of PDK component facts. The actual
component-by-component reference material lives in the live MCP
tools and is queried fresh every turn from the current PDK source.
The rule files are conventions; the tools are truth.

Alongside the rule files, the same setup ships seven task-specific
agents (form-builder, layout, image-analyser, PDK checker, test
agent, app-setup, component-selector), seven slash commands, and a
SessionStart hook. From `setup_workspace` onward, every Claude Code
session in any HMCTS Crime project automatically has the right
conventions, agents, and commands loaded.

**A SessionStart hook keeps that knowledge fresh.** When PDK source
moves upstream (new component, breaking change, validator rename), a
DevOps-runnable script regenerates the plugin's combined-hash. The
SessionStart hook on each developer's machine notices the hash mismatch
and sets a flag. On the next session start, Claude tells the developer
"an update is available" and asks whether to apply.

**An OAuth proxy ensures per-developer GitHub identity in production.**
Each developer authenticates once via the standard GitHub OAuth flow
(browser-based, no PATs), and from that point every GitHub call inside
a tool handler uses *that developer's* GitHub access token. Audit
trails attribute reads to identifiable developers automatically.
Revocation is automatic when a developer leaves.

**Gate 1 specs are captured via structured elicitation, not
conversational Q-and-A.** Every creation task starts with Claude
running a small project introspection (read `package.json` for ngrx
flags, read `angular.json` for the selector prefix, glob common store
and route file patterns) then calling `gate_intake` with the
declared task type plus those introspection results. On clients that
render MCP elicitation (CLI Claude Code 2.1.76+), the developer sees
a real interactive form -- checkboxes, dropdowns, multi-select arrays,
text inputs -- with detected paths and conventions pre-filled as
defaults. On clients that don't render the form (the VS Code MCP
extension at the time of writing auto-declines elicitation requests),
the tool returns a structured Markdown intake that Claude shows the
developer; the developer replies in chat with their answers; Claude
parses them and re-calls the tool with `submittedAnswers` for
schema-level validation. Either path produces the same confirmed
Gate 1 spec; the user experience differs but downstream behaviour is
identical. This replaces the previous conversational gate flow where
Claude asked questions one at a time -- a flow that, in real-world
testing, was sometimes silently skipped when a detailed prompt arrived,
producing the failure cascade documented in the witness register
post-mortem (Gate 1 skipped -> agents spawned without confirmed
specs -> training-data fallback -> wrong components built).

## 3. Why this matters strategically

The HMCTS Crime Frontend developer experience improves measurably:

- **Time to first working feature drops.** A developer new to PDK who
  uses Claude Code with this plugin produces correct PDK code on the
  first attempt instead of the third or fourth iteration.
- **Senior-developer review burden drops.** "Is this a hallucinated
  PDK pattern?" stops being a question because Claude saw the actual
  PDK pattern in this turn's context.
- **Onboarding time for new HMCTS Crime Frontend developers
  compresses.** The rules, gates, and agents that ship via
  `setup_workspace` encode conventions a new developer would
  otherwise learn over months.

The plugin is also infrastructurally significant for HMCTS Crime
beyond just-this-tool:

- **It establishes a pattern for Crime MCP plugins.** Future
  framework-specific plugins (cp-react, cp-be, etc.) can build on
  the same `crime-mcp-register` foundation.
- **It demonstrates a model for connecting Claude Code to
  domain-specific source repositories.** The pattern is not specific
  to PDK -- any HMCTS Crime team that has authoritative source code
  the model needs to see live can apply the same architecture.
- **It validates the OAuth-per-developer model for HMCTS hosted AI
  tooling.** The audit and revocation properties are reusable for
  any future HMCTS Crime AI service that needs GitHub access.

## 4. The OAuth security position

This is the section to read closely if security review is the
gating concern.

### What the plugin avoids

The default failure mode for an MCP server that needs GitHub access
is to share a service-account credential -- a long-lived PAT or
GitHub App installation token sitting in environment variables on
the hosted server. That pattern is bad for three reasons:

1. **No per-developer attribution.** Audit logs show "the system"
   accessing GitHub. There's no way to ask "which developer pulled
   this file last Tuesday?"
2. **No automatic revocation.** A developer leaving HMCTS Crime
   doesn't lose plugin access until someone goes and removes them
   from the access list manually. That manual step is forgotten in
   real organisations.
3. **Broad blast radius from credential leakage.** A leaked PAT
   grants whoever has it access to everything the service account
   can see -- across all developers, all repos in scope.

HMCTS policy explicitly forbids manually-generated PATs. The plugin
does not use any.

### What the plugin does instead

The hosted server runs a full OAuth 2.1 + PKCE proxy in front of
GitHub. The first time a developer connects from their Claude Code
install:

1. Their browser is redirected through the standard GitHub OAuth
   flow.
2. They authorise the **GitHub CLI OAuth App** -- GitHub's first-party
   OAuth application, not a manually-created PAT. Authorisation is
   visible in the developer's GitHub settings under "Authorized OAuth
   Apps."
3. Our server exchanges the GitHub code for a real GitHub access
   token, captures the developer's GitHub `login`, and issues an
   opaque short-lived (1-hour) Bearer token to Claude Code.

From then on, every MCP request from that developer's Claude Code
carries the Bearer. The server looks it up, finds the associated
GitHub access token, and uses it for all upstream GitHub calls.

### What this gets you

| Property                        | How                                                                |
|---------------------------------|--------------------------------------------------------------------|
| Per-developer audit             | Every GitHub call attributed to the developer's GitHub identity    |
| Automatic revocation            | Developer leaves -> their GitHub auth on the OAuth App revoked  -> their MCP access stops working without operator intervention |
| Scope inheritance               | If their GitHub access to PDK changes, their plugin access changes automatically |
| No shared credential to leak    | There is no shared credential -- nothing to rotate, nothing to vault |
| No PAT visible to anyone        | Tokens are server-side; opaque bearers to Claude Code              |

### Token lifetimes

All tokens are crypto-random, opaque, base64url. None are JWTs --
verification is by lookup, not signature. Revocation is delete-from-map.

| Token              | TTL   | Storage         |
|--------------------|-------|-----------------|
| Auth code (ours)   | 60 s  | In-memory, single-use |
| Access (ours)      | 1 h   | In-memory       |
| Refresh (ours)     | 2 days| In-memory       |
| GitHub access      | App-defined | In-memory, paired with our session |

### What you operate

Three environment variables on the hosted server -- the OAuth client
ID, the client secret, the public base URL of the server. The OAuth
App is registered once on github.com under the HMCTS organisation.
The client secret rotates on the OAuth App's lifecycle, not on every
session.

### What developers experience

A one-time browser flow on first connection: "Sign in with GitHub."
After that, transparent. Re-runs only when the refresh token expires
(two days) or the developer explicitly revokes. The same authentication
the developer already has with GitHub becomes the authentication for
the plugin. Nothing new to remember.

## 5. The AST extraction pipeline -- our defining technical claim

The plugin's central technical claim: every fact about PDK that Claude
sees is extracted from the live source by walking the TypeScript AST.
There is no hand-curated component catalogue, no parallel regex code
that drifts, no description database that goes stale.

### Why this is the right architecture

PDK is a TypeScript codebase. Components are TypeScript classes
decorated with `@Component(...)`, with inputs declared as `@Input()`
properties or `input()` factory calls. Validators are static members
on classes whose first-parameter type distinguishes "validator-method"
from "factory."

A regex extractor over this kind of source is a constant maintenance
burden. Every new pattern PDK introduces -- signal inputs, model
inputs, getter/setter inputs, definite-assignment forms, base-class
inheritance, generic types, union types with nested generics, mixin
patterns, host bindings -- requires another regex. Each regex tweak
has its own off-by-one bugs, its own corner cases, its own moments
where it silently produces a wrong answer.

An AST walk is free of these. Every supported pattern works the same
way: read the AST node, extract the fields, return a typed structure.
When a future PDK introduces a pattern we haven't seen, the AST walk
keeps working -- the new pattern is just unfamiliar TypeScript syntax
that the compiler still parses correctly.

### Why we used the raw compiler API

`ts-morph` is a popular convenience wrapper. We considered it. We chose
the raw `typescript` package's compiler API for two reasons:

1. **The TypeScript compiler is already a dependency.** Adding
   `ts-morph` would mean a parallel layer that does the same job. ~30
   MB extra disk and a small layer of indirection that doesn't add
   capability.
2. **The code reads closer to what the TypeScript language service
   is actually doing.** Maintaining the AST walk is the same skill as
   reading any compiler-API code. There's one thing to learn, not two.

The cost is verbosity -- the AST walk is more code than the
ts-morph equivalent would be. The benefit is fewer dependencies
and a closer match to the underlying behaviour.

### What the AST extractor does

For each PDK component file, `summariseFile` produces zero or more
`ComponentSummary` records. Per summary:

- Selector, class name, file path, framework type
- Inputs: every `@Input()` decorated property and every signal
  `input()` / `input.required()` / `model()` factory call -- including
  inherited inputs (one extends-level deep, in the same file)
- Outputs: `@Output()` `EventEmitter<T>` and signal `output<T>()`
- ControlValueAccessor `writeValue` parameter type, when implemented
- FormFieldControl V1 vs V2 detection via providers metadata
- Const-array vs direct-export resolution from `public_api.ts`
- Self-reported confidence: `inputsComplete: false` and human-readable
  warnings when the extractor knows it couldn't see something (e.g.
  base class is in a separate file)

Cross-file type resolution is a separate pass. When a component input
has a type like `PdkColor` declared elsewhere, the extractor consults
a project-wide map and substitutes the resolved value (e.g. the
literal union members) into the summary. This means the model sees
*what values the input accepts*, not just *the type name it has*.

### Why this matters operationally

The same extractor runs in two places:

- **At runtime**, when Claude calls `pdk_get_component`, we fetch the
  file and run the extractor live.
- **At generation time**, when DevOps runs `npm run generate:pdk`,
  the same extractor runs over every PDK file and the results are
  rendered into the knowledge files that ship to dev machines.

There is no second extractor. No drift between "what the runtime
tool says" and "what the static knowledge says." Updates to PDK
flow through a single code path; bugs in the extractor are fixed
in one place; the AST walk is the source of truth.

### Self-owned

The extractor is in this repository, written by HMCTS Crime engineers.
It is not a third-party Angular-AST library or a general-purpose
component-cataloguer wrapped for our use case. It targets the patterns
PDK actually uses, surfaces the warnings PDK actually needs to surface,
and evolves with PDK source -- not with someone else's release schedule.

## 6. The knowledge update lifecycle

The plugin keeps developer machines in step with PDK without anyone
having to remember to refresh.

### How the loop works

```
PDK source moves
  -> DevOps runs `npm run generate:pdk` against the latest PDK
     - Regenerates knowledge/PDK.md, PDK-FORMS.md, components-snapshot.json
     - Computes a fresh combined hash, writes to knowledge/version.json
     - Commits and merges to the plugin repo's main branch
     - The hosted server's /version endpoint now serves the new hash
  -> Developer starts a new Claude Code session
     - SessionStart hook fires, hits /version, sees hash mismatch
     - Touches ~/.claude/pdk-update-available
  -> Claude Code initialises, instructions field reaches Claude
  -> Claude reads installed.json (succeeds) and pdk-update-available
     (succeeds), is in the "update pending" branch
  -> Claude tells the developer "knowledge update available, apply
     now or defer?"
  -> Developer chooses
     - Apply now: Claude calls update_knowledge, the server bundles
       the refreshed knowledge into a single-use download tarball and
       returns the URL. Claude curls + tar-extracts it on the
       developer's machine, applies the CLAUDE.md merge with Read+Write,
       deletes the update flag, asks for restart.
     - Defer: Claude proceeds normally with the developer's request,
       stops checking the flag this session
```

### Why "ask before applying"

An earlier iteration had Claude auto-apply the update on seeing the
flag. Field testing surfaced the failure mode: developers were mid-task
when the update fired, lost in-progress work to the restart, and
sometimes didn't realise the update had happened (continuing on a
session whose rule files were partly the old set, partly the new set).

The current ASK-first behaviour lets the developer choose when to take
the disruption. Defer is always an option. The flag stays set until
they confirm.

### Why a flag file and not a banner

The earlier iteration also tried emitting a banner to stderr from a
`PreToolUse` hook on every tool call -- the idea being that Claude
would see "PDK update available" in its context. Empirical testing
established that Claude Code does not surface PreToolUse stderr to
the model's reasoning context. The banner was visible only in the
developer's own terminal, not to Claude. The PreToolUse hook was
removed; the SessionStart hook + flag file is the only Claude-observable
channel.

This negative finding is documented because it is the kind of detail
a careful reviewer will reasonably ask about. We tried two channels;
one didn't work; we removed it; we don't pretend it works.

## 7. The dev-machine seeding model

Each developer's first connection to the plugin establishes the local
state Claude Code uses for every subsequent session. After
`setup_workspace` runs, the developer's home directory contains:

- **An install marker** at `~/.crime-frontend-developer-mcp/installed.json`
  that the plugin reads at every session start to know setup is done.
- **A version cache** at `~/.crime-frontend-developer-mcp/version.json`
  that the SessionStart hook compares against the remote.
- **A merged section in `~/CLAUDE.md`** -- bounded by markers, so the
  developer's own custom rules above and below are preserved. The
  merge replaces the marker-bounded section in place; it does not
  append.
- **Rule files in `~/crime-frontend-claude/cp-angular/`** -- the
  always-shipped ones (ARCHITECTURE, GATES, ROUTING, SIGNALS, PDK,
  PDK-FORMS, PDK-LAYOUT) plus conditionals (NGRX-STORE if the project
  has @ngrx/store, SIGNAL-STORE if it has @ngrx/signals).
- **Seven task-specific agents in `~/.claude/agents/`** -- the gating
  rules for routing live in GATES.md.
- **Seven slash commands in `~/.claude/commands/`** -- shortcuts
  surfaced in Claude Code's slash menu.
- **The SessionStart hook scripts in `~/.claude/hooks/`** -- bash
  for macOS / Linux / WSL, PowerShell for Windows.
- **A registration in `~/.claude/settings.json`** that runs the hook
  on every session start.

### Idempotent

`setup_workspace` is safe to re-run. Existing files are overwritten,
the CLAUDE.md merge replaces in place, and stale hook entries from
older installs are cleaned up automatically. A developer who runs
setup twice produces the same state as a developer who runs it once.

### Conditional rules detected from the project

Before calling `setup_workspace`, Claude reads the developer's
`package.json` and detects `@ngrx/store` and `@ngrx/signals`. The flags
are passed as `"true"`/`"false"` strings; the server uses them to
decide which conditional rule files to ship. A project that uses
neither gets neither rule file, avoiding the situation where Claude
applies "use signal stores" to a project that doesn't have the package.

### Cleanup of older install state

When `setup_workspace` runs against a developer machine that has older
plugin state (e.g. from a previous install where PreToolUse hooks
were registered, or where the SessionStart command had a now-removed
mode argument), the apply step actively removes those stale entries
from `settings.json`. User-added hooks unrelated to the plugin are
preserved. Stale throttle markers are deleted. The developer ends up
with the current canonical state regardless of where they started.

## 8. Self-contained, no third-party plugins

A real concern with adopting any AI tool inside HMCTS is supply-chain
exposure. Every dependency is a vector. Every third-party package is
something that can be compromised, abandoned, or relicensed.

The plugin's runtime dependency surface is minimised:

- `@hmcts/crime-mcp-register` -- our own runtime foundation, in
  HMCTS Crime ownership
- `@modelcontextprotocol/sdk` -- the MCP SDK from Anthropic. First-party
  to the protocol; unavoidable.
- `@octokit/rest` -- GitHub's official Node SDK. First-party from GitHub.
- `zod` -- schema validation. Widely-used, MIT licensed, stable.
- `typescript` -- compiler. Used both for build and at runtime by the
  AST extractor.

Total: 5 runtime dependencies, all from first-party or
extensively-vetted sources. No "AI assistant orchestration framework"
packages, no third-party Angular component catalogues, no proprietary
SDKs.

The AST extraction work, the OAuth proxy, the SessionStart hook
scripts, the rule files, the task-specific agents, the slash commands
-- all of this is HMCTS Crime engineering. We own the surface that
matters.

## 9. Concrete proof point: the witness register exercise

The repository ships an exercise prompt at
[EXERCISE-WITNESS-REGISTER.md](./EXERCISE-WITNESS-REGISTER.md). It
asks Claude Code to build a small but realistic feature: a witness
register with two views, a search panel with autosuggest disambiguated
by date of birth, paginated results, and shared store state.

The exercise has been run multiple times during plugin development
and the most recent run produced:

- **27 files** written by `setup_workspace` on a clean install
- **5 tool calls** by the `cp-form-builder` subagent for the search
  form, taking 71 seconds end-to-end
- **`pdk-autosuggest-lite`** chosen over `pdk-autosuggest` because it
  natively supports `mapSuggestionToSubtitle` for the date-of-birth
  disambiguation -- a decision driven by the MCP returning the
  feature's input on the lighter component
- **`cpp-intelligence-*`** as the selector prefix, read from the
  project's `angular.json` -- never `app-`
- **6 honest gaps** flagged by Claude in the post-implementation
  review: a computed-vs-stored semantics question on the filtered
  set, an imperative validation pattern that works but isn't
  declarative, a multiline address rendering workaround, a missing
  not-found-state for invalid IDs, search-form state not
  round-tripping through navigation, an autosuggest event-timing
  assumption -- all genuine engineering concerns, none of them
  pretending the produced code was perfect.

This is what the plugin actually does, end-to-end, today. The
exercise is included so reviewers can run it themselves.

## 10. Iteration roadmap

The current release is `0.1.0-beta.0`. The roadmap below describes
the planned trajectory toward `1.0`.

### v0.1.x -- consolidation (current)

- Iteration on the witness-register exercise findings
- Better behaviour around computed-vs-stored state semantics in
  SIGNAL-STORE.md
- Documentation of any further mid-plugin findings as they emerge

### v0.2.0 -- project-flexibility

- Setup splits into universal Phase A (always ships) and Crime-Angular
  Phase B (ships when a session opens inside a CP Angular project).
  Today, setup must be run inside a project where `package.json`
  exists and ngrx flags can be detected. v0.2 lifts that constraint.
- Per-project knowledge isolation: rules conditional on detection
  flags are loaded only when the developer's session is in a project
  matching the conditions.

### v0.3.0 -- multi-framework

- `framework` dimension in the knowledge folder structure
  (`knowledge/cp-angular/`, `knowledge/cp-react/`, etc.)
- Detection of which framework the project uses based on installed
  npm packages
- Per-framework agents and slash commands

### v0.4.0 -- multi-library

- `RepoConfig` parameterisation per tool invocation
- Project's `package.json` drives the choice of which UI library
  source to query

### v0.5.0 -- production hardening

- Load testing under realistic concurrent-developer workloads
- Persistent session store option (today's in-memory store is
  acceptable for v0.x; a hosted production deployment that needs
  to survive restarts without re-auth will want persistence)
- Custom HTTP route extension point for consumers that need
  endpoints beyond the built-in set

### v1.0.0 -- semver lock

- API surface stabilised after at least one external consumer
  has integrated against the v0.x line
- Public commitment to semver discipline

## 11. Operational requirements

For a hosted production deployment of the plugin, the operational
checklist:

**Infrastructure:**

- A long-running process able to serve HTTP SSE on a public URL
- Outbound HTTPS to api.github.com and github.com
- Persistent disk for the working tree (read-only at runtime)

**Configuration:**

- `CRIME_MCP_MODE=prod`
- `PORT=<port>` (default 8080 if unset)
- `GITHUB_OAUTH_CLIENT_ID=<value>` from the GitHub OAuth App
- `GITHUB_OAUTH_CLIENT_SECRET=<value>` from the GitHub OAuth App
- `OAUTH_BASE_URL=https://your-public-mcp-url.example.com`

**One-time GitHub OAuth App provisioning:**

A GitHub OAuth App must be registered for the deployment. Typical
practice is one OAuth App per HMCTS Crime deployment -- a single
App for the canonical hosted plugin. Custom-environment deployments
(preview, staging, regional alternates) may register their own
distinct Apps to keep their callback URLs and audit trails separate.

For each OAuth App:

- Register the App under the HMCTS organisation on github.com
- Set its callback URL to `<OAUTH_BASE_URL>/callback`
- Capture the client ID and secret -- both are required by the
  server's environment variables above
- Store the secret in your secrets manager (it is the only sensitive
  credential the server needs at rest; treat it as such)

The OAuth App's identity governs which GitHub OAuth Apps developers
see in their GitHub account's "Authorized OAuth Apps" list when they
authorise the plugin. Naming the App clearly (e.g. "HMCTS Crime
Frontend Developer MCP") makes revocation straightforward when a
developer leaves.

**For Crime Frontend developers:**

- Claude Code installed
- Outbound HTTPS to the OAUTH_BASE_URL
- A GitHub account with read access to PDK
- One-time browser authentication: "Sign in with GitHub" through the
  Claude Code OAuth flow

**For build scripts (DevOps):**

- `gh` CLI installed and authenticated, OR `GH_TOKEN` set in the
  CI environment from a service-account or GitHub-App token
- Node 20+
- The plugin source tree

`gh` CLI is used only for `generate:pdk` and any other build-time
script that runs outside an MCP request lifecycle. It is *not* the
production runtime auth path. Production runtime auth is OAuth.

## 12. Honest limitations

For a plugin shipping into HMCTS, the right list to surface is "what
this doesn't do yet," not "everything is great." This section.

### The first iteration is Angular + PDK only

Today's knowledge files, agents, and rules target cp-angular and
PDK exclusively. A developer working in a non-Angular project would
get rules they can't apply. A developer working in an Angular project
that doesn't use PDK gets rules that don't fit their context. The
plugin's tool layer is parameterised over `RepoConfig` -- the
extension is straightforward in code -- but the knowledge content
to support other framework-and-library combinations does not yet
exist.

### Setup must run inside a project with a package.json

The first-action check Claude does before calling `setup_workspace`
includes reading the project's `package.json` to detect ngrx flags.
A developer who connects to the plugin without a package.json in the
working directory cannot complete setup correctly. v0.2 lifts this
by splitting setup into universal-vs-project phases.

### The hosted server has not been load-tested

We have not run a production-shaped load test with multiple
simultaneous developers. The operative assumption based on the
in-memory data structures is that one process can comfortably handle
in the dozens of concurrent developers. Before any rollout that
expects substantially more than that, a load test is required.

### Session store is in-memory

A server restart logs every developer out; they re-auth on next
reconnect. This is documented and accepted: OAuth flows are cheap,
and persistent session storage introduces operational complexity
disproportionate to the v0.1 deployment scale. v0.5 includes
persistent storage as an option.

### `pdk_diff_components` is implemented but lightly tested

The mechanism (snapshot baseline produced by the generator,
compared against live source at query time) works in development.
Production behaviour with a real HMCTS-scale change history has
not been exercised.

### What is NOT a limitation, in case it looks like one

- **The 24-hour cache TTL.** This is a deliberate operational choice,
  not a bug. PDK source changes weekly at most under normal
  conditions; a longer TTL with explicit-invalidation paths is the
  right shape.
- **No `/revoke` OAuth endpoint.** Sessions expire via TTL.
  Acceptable in v0.1; addable in a future minor.
- **The OAuth proxy is GitHub-specific.** A future minor of
  `crime-mcp-register` could parameterise the upstream IdP. The
  consumer plugin doesn't have to change.

## 13. What adopting the plugin involves

Adopting this plugin commits HMCTS Crime to:

- A specific runtime architecture (`crime-mcp-register` foundation,
  this consumer plugin on top)
- A specific operational mode (hosted SSE service with OAuth proxy
  in front of GitHub)
- A specific developer experience (Claude Code with knowledge files
  installed automatically; per-developer GitHub authentication via
  browser flow)
- A specific iteration cadence (small-version releases tracking PDK
  source changes; planned trajectory toward v1.0)

Risks worth naming explicitly:

- **Lock-in to MCP and Anthropic.** The plugin runs on MCP. If
  Anthropic deprecates MCP or fundamentally changes its semantics,
  the plugin would need migration. Mitigation: MCP is an open
  protocol with multiple implementing clients; even if Claude
  changed, the same plugin could potentially serve other MCP-aware
  tools.
- **Lock-in to GitHub.** The plugin's data source is GitHub. If
  HMCTS migrated PDK to a different code host, the GitHub client
  in the register would need an equivalent for the new host.
- **Operational ownership.** The hosted plugin needs an owner --
  someone deploying, monitoring, refreshing, and updating. The
  ownership question is not a code question and is out of scope for
  this document.

Mitigations the plugin already has in place:

- **Scoped surface area.** The plugin doesn't touch developer
  productivity outside Claude Code, doesn't replace any existing
  HMCTS tooling, doesn't ingest or store sensitive HMCTS data. The
  data it sees is PDK source code -- already accessible to every
  Crime Frontend developer through their normal GitHub access.
- **Audit-first design.** The OAuth proxy makes per-developer
  attribution automatic. No after-the-fact instrumentation needed.
- **No runtime persistence.** No database, no encrypted-at-rest
  secrets, no migration burden. Server restarts cost nothing
  meaningful.
- **Open architecture.** Every layer is documented, in this and the
  ARCHITECTURE document, in code that lives in HMCTS Crime
  ownership.

This is what we have. The plugin is operational, has been tested
end-to-end on the witness register exercise, and is shipped for
review.

We're confident in the architecture and we're honest about what's
not finished. If anything in this document changes the picture,
raise it -- we can address most concerns; some genuinely require an
architectural pivot. We'd rather know now than after rollout.

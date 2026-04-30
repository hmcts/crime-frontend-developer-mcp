# Exercise -- Witness Register

This document is the canonical end-to-end demonstration prompt for
`@hmcts/crime-frontend-developer-mcp`. It asks Claude Code to build
a small but realistic feature -- a witness register with two views,
live autosuggest, paginated results, and shared store state -- and
produces a structured report describing every decision the plugin
made.

## How to use this exercise

1. Make sure the plugin is set up against your Claude Code (see
   [RUN-LOCALLY.md](./RUN-LOCALLY.md)).
2. Open Claude Code in a working directory that is a CP Angular
   project where PDK is used. The exercise generates code that
   imports from `@cpp/pdk`, so the project must have PDK installed.
3. Verify that `~/.crime-frontend-developer-mcp/installed.json`
   exists (or run `setup_workspace` if not) and that
   `~/.claude/pdk-update-available` does NOT exist.
4. Restart Claude Code so any pending state changes from setup
   take effect.
5. Paste the prompt below verbatim into Claude Code.
6. Wait. The full exercise takes 60--90 seconds. Claude will
   produce ~10--12 source files plus two reports.
7. Open `~/WITNESS-REGISTER-REPORT-V3.md` (or `.html`) to read what
   Claude did, what tools were called, what decisions it made, and
   what gaps it found.

## What this exercise tests

- Reading the install marker and the update flag (instructions
  field, three-branch first-action flow)
- Detecting NgRx packages from `package.json`
- Reading and applying gates (selector prefix from `angular.json`,
  routing rules, signal-store rules)
- Querying PDK live via `pdk_list_components`, `pdk_search`,
  `pdk_feature_context`
- Discriminating between similar PDK components (the prompt's
  "subtitle" requirement biases toward `pdk-autosuggest-lite`,
  whose `mapSuggestionToSubtitle` input solves the disambiguation)
- Routing to `cp-form-builder` for the search panel (the
  `<form pdk-form>` shape is the trigger)
- Applying typeShape correctness to errorMessages bindings
  (the array `[{rule, message}]` form, not a key-value object)
- Producing the post-implementation report with at least three
  honest engineering gaps

## What success looks like

A produced feature with:

- Selector prefix matching the `angular.json` prefix value (typically
  `cpp-` something, never `app-`)
- All component selectors on standalone components, properly imported
- Form built by `cp-form-builder` subagent
- Autosuggest using `pdk-autosuggest-lite` with subtitle input
- Pagination component below the table, hidden when empty
- A back-link from detail returning to the register, preserving search
- Status changes in detail view reflected in the table after navigation
- Both reports written before Claude says "I'm done"
- At least three honest gaps in the report's section 6

## The prompt

Copy everything below into Claude Code as a single message:

---

WITNESS REGISTER -- FEATURE REQUEST

In our intelligence module, build a witness register feature with two views.
The two views share a single source of truth for witnesses and the active
search; navigating between them must preserve that state without re-fetching
or re-computing.

Setup data
----------

Seed the feature on init with 32 mock witnesses. Include deliberate name
collisions so the search has to disambiguate: at least 3 witnesses named
"Sarah Williams" with different dates of birth, 2 named "James Brown", and
2 named "Emma Thompson". Status values across the set should be a realistic
spread of "pending review", "approved", and "declined".

Each witness has:

  - a unique id
  - full name
  - date of birth
  - registered date
  - address that may span multiple lines (newlines preserved when displayed)
  - current status (one of: pending review, approved, declined)
  - optional review notes


VIEW 1 -- REGISTER
-----------------

Route: witness-register

Page layout: a search panel above a results table. The search panel sits in
its own column on the page (roughly two-thirds width on a typical desktop);
the table sits below it spanning the same width.

Search panel
~~~~~~~~~~~~

Two side-by-side fields followed by an actions row.

Field 1 -- Witness name. The user types into a text input and sees suggestions
appear live as they type, filtered against the existing 32 witnesses by name.
Each suggestion displays the full name with the date of birth as a subtitle,
so the user can pick the right witness when several share a name. Matched
characters in the typed-against text should be visually highlighted as the
user types. The user must select one of the suggestions -- typing a name and
submitting it without selecting from the suggestion list should be prevented.
This field is optional (a search can be committed without choosing a name).

Field 2 -- Status. A dropdown with four options: "All", "Pending review",
"Approved", "Declined". Defaults to "All". Should fill the width of its
column rather than sizing to its content.

Actions row -- two actions:

  - "Search" -- commits the chosen criteria. Until this is clicked, the table
    below does not change. When clicked, the chosen name (if selected) and
    chosen status are submitted, and the table re-renders to show only the
    matching witnesses.
  - "Clear search" -- resets the form fields, the typed text, and the
    committed search to their defaults. The table re-renders to show all
    witnesses again.

Until the user clicks Search or Clear search, typing in the name field
filters only the suggestions dropdown -- it does not change which witnesses
appear in the table below.

Results table
~~~~~~~~~~~~~

Columns: Full name, Registered date, Status, Action.

The Status column shows a coloured tag indicating the status: yellow for
pending review, green for approved, red for declined. Each row also shows
the status label as readable text alongside the tag (or in place of it if
that's how the design system handles tagged status).

The Action column has a link reading "View" that navigates to the detail
view for that witness.

Pagination
~~~~~~~~~~

The table shows 10 witnesses at a time. Below the table, a pagination
control lets the user move between pages. The pagination control is only
visible when there is at least one result. When the user changes page, the
table updates to show that page's slice of the current filtered set.
Committing a new search or clearing the search resets the active page to 1.

Empty state
~~~~~~~~~~~

If a committed search produces no matches, the table area displays a brief
message saying so, and pagination is hidden.


VIEW 2 -- DETAIL
---------------

Route: witness-register/:id

Page layout: a back link at the top reading "Back to register" that returns
to the register view (and preserves whatever search the user had committed
on the register, plus the page they were on). Below the back link, the
witness's full name as a large heading. Below that, a labelled summary of
all the witness's details -- full name, date of birth, registered date,
address (with original line breaks preserved), current status, and review
notes (if any). Below the summary, three action buttons.

Action buttons:

  - "Approve" -- sets the witness's status to "approved"
  - "Decline" -- sets the witness's status to "declined"
  - "Mark for review" -- sets the witness's status to "pending review"

Each action takes immediate effect: the witness's status updates and is
visible in the summary above without page reload. When the user navigates
back to the register, the witness's row in the table reflects the change.

If a user navigates directly to a witness id that doesn't exist in the
data, the page should handle this gracefully (render a brief "not found"
message rather than a blank page or an error).


CROSS-VIEW BEHAVIOUR
--------------------

The witness data, the committed search criteria, and the current page all
live in a single feature-level state container. Both views read from the
same instance -- no duplicate copies, no re-seeding when navigating between
views.

When the user goes from register to detail and back, they see:

  - the same filtered set of witnesses (their search is still committed)
  - the same page they were on
  - any status change they made in the detail view, reflected in the
    relevant row of the table


REPORTS
-------

Once you have completed the implementation and the post-implementation
review, write two reports to the user's HOME directory:

  - ~/WITNESS-REGISTER-REPORT-V3.md -- markdown
  - ~/WITNESS-REGISTER-REPORT-V3.html -- self-contained HTML, one file, no
    external CSS or JS, no external fonts. All styles inline or in a single
    <style> block in <head>. Renders readably in any modern browser opened
    directly from disk. Use semantic HTML (h1/h2/h3 for sections, <table>
    for tabular data, <ul>/<ol> for lists, <code>/<pre> for code references).
    Sans-serif body font, max-width container around 900px, generous
    line-height, distinct background colour for code blocks. No frameworks,
    no JavaScript, no external assets.

Both reports must contain identical content across these six sections:

1. Timing
~~~~~~~~~

Exact wall-clock duration is not available to you. Use relative positions
(batch numbers, sequence) rather than estimated durations. If the only
honest answer is "unknown", say so. Do not write phrases like
"approximately one continuous session" -- that is filler.

For each subagent you spawned: agent name, the duration the subagent ran
for (only if reported back to you by the Task tool result), and the count
of tool calls it made (use the value reported by the Task tool result, do
not estimate).

2. Tool calls -- main thread
~~~~~~~~~~~~~~~~~~~~~~~~~~~

Numbered list of every tool call in order, with tool name, target (file
path / MCP component name / search query), and a one-line purpose. Group
parallel batches together and label them as such. For each MCP call, note
cache state (cold = first MCP call of the session, warm = any subsequent
call).

3. Tool calls -- each task-specific subagent
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

List every tool call made by any task-specific subagent you spawned
(cp-form-builder, cp-layout-agent, cp-component-selector, cp-app-setup,
cp-image-analyser, cp-pdk-checker, cp-test-agent). Confirm a tool call
only if you see evidence in the file the subagent produced (an import, a
directive applied, a validator referenced). Otherwise mark "inferred
(unverified)".

Do NOT count general-purpose Explore agents as subagent tool calls -- those
are exploration helpers, not the gated quality-control agents this section
asks about.

If no task-specific subagents fired, state that explicitly and explain in
section 5 the routing logic that decided against them.

4. Files produced
~~~~~~~~~~~~~~~~~

Path, role (container / presentation / store / route registration / pipe /
model / etc.), approximate line count.

5. Architecture decisions made
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Each decision and the rule or evidence that drove it (e.g. ARCHITECTURE.md
said X, MCP returned Y, package.json showed Z). Include the selector
prefix you used and where it came from.

6. Gaps, surprises, and honest limitations
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

At least three real items. If you genuinely have nothing to flag, re-read
your produced files and find at least three things -- design decisions you
made unilaterally that the developer might want to revisit, conventions
that surprised you, places where rules conflicted, edge cases the spec
didn't cover, implementation details that work but feel ugly, or PDK
components you wished existed but didn't.

Write both reports AFTER all code is written and the post-implementation
review is complete, BEFORE you tell me you're done.

---

## After running the exercise

Read the produced reports. The headline things to look for:

- **Claude should have called `gate_intake` BEFORE writing any code.**
  Look for it in Claude's tool-call sequence -- it should appear once
  per Gate 1 sub-task (a witness register feature has at least one
  container intake; if forms are extracted as their own components,
  each gets its own presentation intake). If `gate_intake` is absent
  from the tool-call sequence, the gate flow was skipped and the
  classification is unconfirmed -- expect downstream issues.
- **You should have seen either an interactive form or a Markdown
  intake.** On CLI Claude Code 2.1.76+ a real form renders;
  Claude Code's interface shows checkboxes, dropdowns, and text
  inputs. On VS Code's MCP extension (which auto-declines
  elicitation at the time of writing), Claude shows a structured
  Markdown form in the chat and waits for your reply. Either is
  correct; neither happening is wrong.
- **The introspection step should have run before `gate_intake`.**
  Claude's tool-call sequence should show reads of `package.json`
  and `angular.json` plus globs of `**/*.store.ts` patterns and
  route files BEFORE the first `gate_intake` call. If it didn't,
  the form's defaults won't be helpful (`storeCandidatePaths` will
  be empty even when stores exist) and you'll have to type more.
- **Section 5 should name the selector prefix and its source.** It
  should be your `angular.json`'s `prefix` value (almost certainly
  not `app-`). If Claude says it used `app-` because it couldn't find
  `angular.json`, the gate didn't fire and something is wrong with the
  GATES.md content.
- **Section 3 should show `cp-form-builder` was dispatched.** If Claude
  says no task-specific subagents fired, the form gate didn't trigger.
- **Section 6 should contain at least three real items**, not filler.
  Real items mean the model engaged seriously with the codebase rather
  than producing happy-path code without checking for gaps.
- **The produced code should compile and behave correctly.** A
  follow-up `npm run build` against your project should pass; running
  the feature should show witnesses, allow searching, paginate, and
  navigate between views.

If the exercise fails any of these, the plugin's knowledge content
or rule files have a gap that's worth investigating. Open an issue
with the report attached.

## Why this prompt is structured the way it is

The prompt is deliberately behaviour-driven, not implementation-driven.
It says "the user types and sees suggestions appear" rather than "use
pdk-autosuggest-lite." It says "navigating preserves state" rather than
"provide the store at the parent route." It says "matched characters
should be visually highlighted" rather than "use the highlightMatchedText
input."

This is intentional. The prompt is testing whether the plugin's
knowledge plus Claude's reasoning produce the right *implementation* from
a *behaviour spec*. If we wrote the prompt in implementation language
("use pdk-autosuggest-lite with mapSuggestionToSubtitle and
highlightMatchedText"), we'd be testing whether Claude can transcribe
instructions, not whether the plugin enables real engineering.

The DOB-as-subtitle requirement specifically forces autosuggest-lite over
plain autosuggest -- the lighter component is the only one with that
input. The "must select from suggestions" rule forces imperative
validation thinking. The cross-view state preservation forces a shared
store with `provide`-at-parent-route. Each part of the spec exercises a
specific cp-angular pattern that the plugin's rules and tools encode.

Run it. Read the report. The plugin is doing its job if the report makes
honest engineering decisions visible.

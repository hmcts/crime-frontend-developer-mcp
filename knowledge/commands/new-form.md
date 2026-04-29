Build a PDK form presentation component via the `cp-form-builder` subagent.

The agent owns the form's template, validators, error wiring, imports, and outputs. It does NOT own the container, store, or routing — those stay on the main thread.

---

## Determine HOST_CONTEXT

The `cp-form-builder` agent reads a `HOST_CONTEXT:` marker in its spawn prompt to decide which error-handling pattern to produce. Two values:

- **`HOST_CONTEXT: CONTAINER`** — the form will be hosted inside a container that takes responsibility for the page-level error summary. Form emits errors upward via `(errors)`. Use this for any form being built as part of a routed feature page (most cases).
- **`HOST_CONTEXT: STANDALONE`** — the form is the only component on its slice of the page, no container exists. Form renders the error summary itself. Rare — only when the developer explicitly says there's no container.

Default if unsure: `CONTAINER`. The agent will warn if the marker is missing.

---

## Spawn template

Pass `$ARGUMENTS` verbatim, with the HOST_CONTEXT line on its own near the top:

```
Build a PDK form presentation component.

HOST_CONTEXT: CONTAINER

$ARGUMENTS
```

Fidelity of `$ARGUMENTS` is essential — never paraphrase or summarise. Field specs, paths, class names, and structural details must reach the agent verbatim.

---

## Subagent lifecycle

If the agent returns with a clarifying question, respond via `SendMessage` to the SAME agent instance. **Never spawn a fresh `cp-form-builder` to provide the answer.** A fresh spawn starts blank, has no spec, and falls back to training-data priors. One form build = one agent instance across all turns.

---

## After the agent completes

The agent runs its own form-specific review checklist before returning. The main thread does not need to re-check what the agent has already verified.

What the main thread DOES check after the agent returns:
- The file was written at the path matching the developer's spec (or to the path implied by Gate 1's container creation workflow if auto-spawned)
- The container's `(errors)="formErrors.set($event)"` and the form's `errors` output are wired together (CONTAINER case)
- The class name matches the developer's spec verbatim

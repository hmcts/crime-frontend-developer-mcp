Create a new container component following CP architecture patterns.

Read CLAUDE.md container/dumb architecture rules before starting. The **named-element rule** applies: any PDK component this container renders must be verified via MCP before any template lands.

---

STEP 1 — Ask: "Inline or external template?"
STEP 2 — Ask: "Component name and feature?"
  Verify: `*.container.ts`, class ends `Container`, in `feature/containers/`
STEP 3 — Ask: "Data dependencies? (NgRx Store / Signal Store / Service / None)"
STEP 4 — Ask: "Add as a route? If yes, path and parent/child?"
  Always use `loadComponent()` for lazy loading.
STEP 5 — Enumerate every PDK element the container renders (see CLAUDE.md "named-element rule"). Spawn `cp-component-selector` with the full enumeration as a single batch — NOT one agent call per element.
STEP 6 — Generate complete container with correct imports (`alsoInCollections[0]` placed directly in `imports: [ArrayName]` — no spread operator), structure, and routing.
STEP 7 — Verify:
  - No GOV.UK classes
  - Every PDK element used appears in the cp-component-selector response
  - No presentation logic in the container (presentation lives in dumb components)

# Generator — DevOps integration guide

`npm run generate:pdk` regenerates the PDK knowledge files from the live `hmcts/cpp-ui-pdk2` repo. This is the automation hook for keeping Claude's orientation data in sync with the upstream PDK.

## What it produces

Files written to `knowledge/`:

- `PDK.md` — orientation + tool catalogue (Claude reads first in every session)
- `PDK-COMPONENTS.md` — per-component details (inputs, outputs, imports, accepted values)
- `PDK-FORMS.md` — form patterns + full validator catalogue
- `PDK-LAYOUT.md` — static layout rules (no dynamic data today; regenerated as-is)
- `version.json` — combined content hash used by SessionStart hooks on developer machines
- `components-snapshot.json` — baseline snapshot for the `pdk_diff_components` tool

## CLI

```bash
npm run generate:pdk              # regenerate all files
npm run generate:pdk -- --check   # exit 0 if in sync, exit 1 if regeneration would change files
```

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success. In generate mode: all files written cleanly. In --check mode: repo is in sync with the live PDK. |
| 1 | **--check mode only.** Regeneration would alter committed files. CI should trigger a regenerate + commit. |
| 2 | Generation failed (network error, parse error, etc.). CI should alert but not retry automatically. |

## CI recommendation

Typical flow for a scheduled CI job that keeps the repo in sync with upstream:

```yaml
# Pseudocode — adapt to your CI system
on:
  schedule: [cron: "*/15 * * * *"]        # poll every 15 minutes
  repository_dispatch:                     # OR fire from PDK repo webhook
    types: [pdk_updated]

steps:
  - checkout this repo
  - npm ci
  - npm run build
  - npm run generate:pdk
  - if git diff --quiet knowledge/; then
      echo "No PDK changes — skipping commit"
      exit 0
    else
      git add knowledge/
      git commit -m "chore(knowledge): regenerate from PDK $(date -Iseconds)"
      git push
    fi
```

The `git diff --quiet` check replaces the `--check` flag in this flow — once files are already regenerated, diffing is the natural gate. `--check` is useful for a "status" job that runs WITHOUT writing, purely to surface drift in a dashboard.

## Determinism guarantees

- **Same upstream PDK → same output, byte-for-byte.** Component records are sorted by class name (`localeCompare`). Const array members preserve source-declaration order. Validator members are sorted alphabetically inside each class. JSON snapshots are written with sorted keys and 2-space indent.
- **`version.json`** includes a wall-clock `generated` timestamp that WILL differ on every run even when content is unchanged. The `hash` field is what developer hooks compare — `hash` is stable across runs when underlying data is unchanged. `--check` mode compares only the hash.
- **`components-snapshot.json`** intentionally omits any timestamp, so repeated runs with unchanged PDK produce a byte-identical file.

## What's included in the combined hash

Everything that affects a developer's local state when the SessionStart hook fires an update:

- All four generated `knowledge/PDK*.md` files
- `knowledge/CLAUDE.md` (maintained by hand, included in the hash so edits propagate)
- Every file under `knowledge/agents/`
- Every file under `knowledge/commands/`

When ANY of these files change — whether because the PDK evolved or a human edited an agent file — the hash changes, and developer machines get flagged to update.

NOT in the hash:
- `components-snapshot.json` (separate artifact for the diff tool)
- `version.json` itself (the hash can't include itself)

## Failure modes and signals

### Ingestion failure (exit 2)

Most likely: GitHub API rate limit, network blip, or the PDK repo is in an inconsistent state mid-push. The script logs `[generate-pdk-md] FATAL: ingestion failed: <reason>` and exits 2. CI should retry after a brief delay (5-10 min) before alerting.

### Partial extraction warnings

`[generate-pdk-md]   WARN: summariseFile failed for <path>` — a specific file in the PDK couldn't be parsed (malformed TS, new syntax the compiler doesn't understand). The generation continues with a hole in the output. These warnings go to stderr; CI should aggregate and surface them on a dashboard but not fail the build for them.

### Empty docs tree

`[generate-pdk-md]   0 doc files to search` — the `projects/docs/src/app` path returned no files. Not fatal: descriptions fall back to JSDoc on the class, then auto-descriptions from the summary shape. Every component still gets a usable description.

## Performance

Typical generation time: 15–25 seconds against the live PDK. Dominated by GitHub fetches for ~170 source files + ~200 docs files + ~40 barrel files. The GitHub client in `crime-mcp-register` caches for 30 minutes by default, so a repeat run within that window is near-instant.

## Local dev workflow

```bash
npm run build              # compile TypeScript to dist/
npm run generate:pdk       # run generator
git diff knowledge/        # review what changed
```

If you want to preview changes without writing, use `--check`. To force regeneration even if the generator thinks nothing changed, just run `generate:pdk` — it always writes (the `--check` gate is opt-in).

## Extending the generator

- **New markdown section:** add a `renderXxx` function and wire it into the `generatedFiles` map in `main()`.
- **New field in the snapshot:** extend `buildSnapshot` and update `pdk_diff_components`'s `BaselineComponent` interface + `diffComponent` comparison logic in lock-step.
- **New tool:** just add it to `pdkTools` in `src/tools/pdk-tools.ts`. The tool catalogue in Part 4 of PDK.md is auto-rendered, so no extra step is needed.

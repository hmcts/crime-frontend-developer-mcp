Scan file for PDK violations — GOV.UK classes, bad imports, form field issues, layout problems.

Read `~/crime-frontend-claude/cp-angular/PDK.md` Part 1, `~/crime-frontend-claude/cp-angular/PDK-FORMS.md`, and `~/crime-frontend-claude/cp-angular/PDK-LAYOUT.md` before starting.

---

Scan **$ARGUMENTS** (or current file) and check:

**GOV.UK violations:** any `class="govuk-*"` attribute
**Import violations:** `PdkModule`, wildcard imports
**Selector violations (attribute directives used as element selectors):**
- `<pdk-form>` — violation, correct: `<form pdk-form>`
- `<pdk-table>` — violation, correct: `<table pdk-table>`
- `<pdk-summary-list>` — violation, correct: `<dl pdk-summary-list>`
- `<pdk-breadcrumbs>` — violation, correct: `<ol pdk-breadcrumb-list>`
- `<pdk-input>` — violation, correct: `<input pdk-input>`
- `<pdk-link>` — violation, correct: `<a pdk-link>`
**Form violations — structural:**
- `<pdk-error-summary>` inside `<form pdk-form>` — violation
- `<pdk-form-field>` without label or empty label — violation
- errorMessages rule without matching validator — violation
- `<input pdk-input>` inside `<pdk-form-field>` WITHOUT `pdk-text-input` — violation
- `<textarea pdk-input>` inside `<pdk-form-field>` WITHOUT `pdk-text-input` — violation
- `[(ngModel)]` on input inside `<form pdk-form>` WITHOUT `name` attribute — violation
- Native `<input>` or `<textarea>` inside `<pdk-form-field>` with no FormFieldControl directive — violation
- `(selectedTabIndexChange)` on pdk-tabs — violation, output does not exist, use `(selectedTabChange)`
- `[sortKey]` on pdk-sortable-header — violation, input does not exist, use `[direction]`
- `(sortChange)` on pdk-sortable-header — violation, output does not exist, use `(directionChange)`
- `[(ngModel)]` and `formControlName` mixed in the same form — violation
- `formControlName` used without `ReactiveFormsModule` in imports — violation
- `[(ngModel)]` used without `FormsModule` in imports — violation

**Form violations — functionally broken (compiles but silently broken):**
- `<form pdk-form>` without `(validSubmit)` bound — violation (valid submissions do nothing)
- `(validSubmit)="onSubmit($event)"` — violation (`$event` is undefined, validSubmit emits void)
- `<form pdk-form>` without `(errors)` bound — violation (invalid submissions are silent)
- `<form pdk-form>` without `<pdk-error-summary>` above — violation (errors never shown)
- Submit button `type="button"` inside `pdk-form` — violation (prevents validSubmit from firing)

**Interactive component violations — functionally broken:**
- `<pdk-pagination>` without `(pageChange)` — violation (page clicks do nothing)
- `<pdk-pagination>` without `[currentPage]`, `[pageSize]`, `[totalResults]` — violation
- `<pdk-sortable-header>` without `[direction]` or `(directionChange)` — violation. `[sortKey]` and `(sortChange)` do NOT exist — writing them is itself a violation
- `<pdk-autosuggest>` without `[suggestions]`, `[mapSuggestionToKey]`, `[mapSuggestionToLabel]` — violation
- `<pdk-autosuggest-lite>` without `[suggestions]`, `suggestionKey` (or `mapSuggestionToKey`), `suggestionTitle` (or `mapSuggestionToTitle`) — violation (`[options]` does not exist)
- `<pdk-error-summary>` without `[errors]` bound — violation (renders empty, focus broken)
- `<pdk-character-count>` without `[value]` and `[limit]` — violation (shows 0/0)
- `<pdk-radio-group>` without `[options]` — violation (renders empty)
- `<pdk-checkbox-group>` without `[options]` — violation (renders empty)
- `<pdk-select>` without `[options]` — violation (renders empty)
**Layout violations:**
- Nested `<pdk-grid>` — violation
- `<pdk-header/footer/phase-banner>` when @cpp/application installed — violation
- govuk grid/typography classes — violation
- `provideCPPApplicationEnvironment()` in component providers — violation

Report: ✅ PASS / ❌ VIOLATIONS (location + what + fix) / ⚠️ WARNINGS

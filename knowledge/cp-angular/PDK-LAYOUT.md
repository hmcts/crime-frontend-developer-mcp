# PDK Layout — Patterns and structural rules

## Container / presentation split

**See `cp-angular/ARCHITECTURE.md` for the authoritative rules.** Containers own data and logic; presentation components own UI. A container's template MUST be a shell — component selectors plus `<h1>` and `<pdk-error-summary>` only. Native HTML in a container is a violation (`ContainerTemplateMustBeShell`).

## Page structure

Typical CP feature page:

```html
<pdk-error-summary [errors]="formErrors"></pdk-error-summary>

<form pdk-form (validSubmit)="onSubmit()" (errors)="formErrors = $event">
  <pdk-grid>
    <!-- fields in pdk-form-field wrappers -->
  </pdk-grid>

  <pdk-button-group>
    <button type="submit" pdk-button>Save and continue</button>
  </pdk-button-group>
</form>
```

## Grid

`pdk-grid` is the standard column container. Most single-column forms don't need it; multi-column layouts do. Query `pdk_get_component('pdk-grid')` for the current input surface.

## Error summary

- Always above the form, never inside.
- Wired to the form's `(errors)` output.
- Array of `{ fieldId, message }` — the error summary renders anchor links that scroll to each field.

## Buttons

Submit button: `type="submit"`, inside `<pdk-button-group>`. Bare `pdk-button` attribute applies the default variant. For other variants, check `pdk_get_component('pdk-button')` for the current `acceptedValues` on the `pdk-button` input.

# PDK Forms — Patterns and validator catalogue

When building any reactive or template-driven form in a CP application, use this file as orientation and query the MCP for exact details.

## Mandatory rule — `pdk-form-field` `[errors]` input

**Never wire `[errors]` on `pdk-form-field` to a FormControl's errors or to an ngModel's errors, in reactive forms OR template-driven forms.**

`pdk-form-field` consumes `NgControl`'s validation errors internally via the `FormFieldControl` it wraps. Wiring `[errors]="form.controls.x.errors"` (reactive) or `[errors]="x.errors"` (template-driven) double-reads the same source and causes timing bugs on `valueChanges`.

`[errors]` is **only** for external sources:
  - Server-returned validation results (e.g. HTTP 422 responses)
  - Cross-field validation that Angular does not compute
  - Parent-component state errors pushed down into the field

If you don't have an external error source, **do not bind `[errors]`**. Leave it off entirely — the form field will render internal validation errors correctly without it.

## Form structure

- `pdk-form` is an **attribute directive on `<form>`** — selector is `form[pdk-form]`, NOT `<pdk-form>`.
- `pdk-error-summary` MUST sit ABOVE the form, never inside.
- Every field wraps in `pdk-form-field` with a non-empty `label`.
- Submit button: `type="submit"` inside `<pdk-button-group>` inside the form.
- Wire `(validSubmit)` and `(errors)` on the form — without `(errors)`, invalid submissions are silent.

## `[errorMessages]` on `pdk-form-field` — array shape, not key-value object

`pdk-form-field` exposes `[errorMessages]` typed as `ErrorMessageConfig[]` — an ARRAY of objects with literal `rule` and `message` fields. Inside the component, the array is searched with `.find(c => c.rule === activeErrorKey)`, so a plain key-value object will silently produce no message and the form will fail validation without surfacing why.

Correct shape:

```html
<pdk-form-field label="Full name"
                [errorMessages]="[
                  { rule: 'required', message: 'Enter the full name' }
                ]">
  <input pdk-input pdk-text-input formControlName="fullName" />
</pdk-form-field>
```

Wrong shape (will not render any message — silent failure):

```html
<!-- WRONG — typed as ErrorMessageConfig[] but bound as object -->
<pdk-form-field label="Full name"
                [errorMessages]="{ required: 'Enter the full name' }">
  ...
</pdk-form-field>
```

Each entry has two fields:
  - `rule` — the validator key. Standard Angular keys (`required`, `email`, `pattern`, `minlength`, `maxlength`) plus PDK-validator-specific keys (`postcode`, `addressLine`, etc. — see the validator catalogue below for which key each validator emits).
  - `message` — `string | ((error: any) => string)`. Use a plain string unless you need to format from the error payload.

The MCP `pdk_get_component` summary now ships the type shape inline alongside the type name (`typeShape: "{ rule: string; message: string | ((error: any) => string) }"`), so verify before binding.

## Validator catalogue

Two mechanisms: attribute directives on inputs, and static members referenced in validator arrays.

### Directives (template-applied)

| Selector | Directive class | Wraps | Error keys |
|---|---|---|---|
| `[addressLine]` | `PdkAddressLineValidatorDirective` | `PdkTextInputValidators.addressLine` | — |
| `[email]` | `PdkEmailValidatorDirective` | `PdkTextInputValidators.email` | — |
| `[futureDate]` | `PdkFutureDateValidatorDirective` | `DateValidators.futureDate` | — |
| `[maxCount]` | `PdkMaxCountValidatorDirective` | `InputValidators.maxCount` | — |
| `[maxDate]` | `PdkMaxDateValidatorDirective` | `DateValidators.maxDate` | — |
| `[maximumLength]` | `PdkMaximumLengthValidatorDirective` | `InputValidators.maximumLength` | — |
| `[maxValue]` | `PdkMaxValueValidatorDirective` | `InputValidators.maxValue` | — |
| `[minCount]` | `PdkMinCountValidatorDirective` | `InputValidators.minCount` | — |
| `[minDate]` | `PdkMinDateValidatorDirective` | `DateValidators.minDate` | — |
| `[minValue]` | `PdkMinValueValidatorDirective` | `InputValidators.minValue` | — |
| `[number]` | `PdkNumberValidatorDirective` | `PdkTextInputValidators.number` | — |
| `[pastDate]` | `PdkPastDateValidatorDirective` | `DateValidators.pastDate` | — |
| `[postcode]` | `PdkPostcodeValidatorDirective` | `PdkTextInputValidators.postcode` | — |
| `[weekDate]` | `PdkWeekDateValidatorDirective` | `DateValidators.weekDate` | — |

### Static members (FormControl validators array)

#### DateValidators

| Member | Kind | Signature | Use as | Error keys |
|---|---|---|---|---|
| `futureDate` | validator-method | `(control: AbstractControl): ValidationErrors \| null` | `DateValidators.futureDate` | — |
| `maxDate` | factory | `(maxDate: Date \| string \| number): ValidatorFn` | `DateValidators.maxDate(maxDate)` | — |
| `minDate` | factory | `(minDate: Date \| string \| number): ValidatorFn` | `DateValidators.minDate(minDate)` | — |
| `pastDate` | validator-method | `(control: AbstractControl): ValidationErrors \| null` | `DateValidators.pastDate` | — |
| `weekDate` | validator-method | `(control: AbstractControl): ValidationErrors \| null` | `DateValidators.weekDate` | — |

#### InputValidators

| Member | Kind | Signature | Use as | Error keys |
|---|---|---|---|---|
| `maxCount` | factory | `(count: number): ValidatorFn` | `InputValidators.maxCount(count)` | maxCount |
| `maximumLength` | factory | `(length: number): ValidatorFn` | `InputValidators.maximumLength(length)` | maximumLength |
| `maxValue` | factory | `(max: number): ValidatorFn` | `InputValidators.maxValue(max)` | maxValue |
| `minCount` | factory | `(count: number): ValidatorFn` | `InputValidators.minCount(count)` | minCount |
| `minValue` | factory | `(min: number): ValidatorFn` | `InputValidators.minValue(min)` | maxValue |

#### PdkTextInputValidators

| Member | Kind | Signature | Use as | Error keys |
|---|---|---|---|---|
| `addressLine` | validator-method | `(control: AbstractControl)` | `PdkTextInputValidators.addressLine` | addressLine |
| `email` | validator-method | `(control: AbstractControl)` | `PdkTextInputValidators.email` | email |
| `number` | validator-method | `(control: AbstractControl)` | `PdkTextInputValidators.number` | number |
| `postcode` | validator-method | `(control: AbstractControl)` | `PdkTextInputValidators.postcode` | postcode |

**Key distinction:** `validator-method` means the method IS a ValidatorFn — reference without parens. `factory` means it RETURNS a ValidatorFn — call with the concrete value. See the "Use as" column for the ready-to-paste form.

## FormFieldControl providers

These components can sit directly inside `<pdk-form-field>` because they provide `FormFieldControl` themselves:

- `pdk-autosuggest` — V2
- `pdk-autosuggest-lite` — V2
- `pdk-checkbox` — V1
- `pdk-checkbox-group` — V1
- `pdk-currency-input` — V1
- `pdk-date-input` — V1
- `pdk-date-picker-input` — V1
- `[pdk-file-input]` — V1
- `pdk-multi-select` — V2
- `pdk-password-input, [pdk-password-input]` — V1
- `pdk-radio-group` — V1
- `pdk-rich-text-input` — V1
- `pdk-searchbar` — V2
- `pdk-select` — V2
- `[pdk-text-input]` — V1
- `pdk-time-input` — V2

# CPP PDK — Orientation

This file orients Claude to the Platform Design Kit. It is one of four PDK files (`PDK.md`, `PDK-COMPONENTS.md`, `PDK-FORMS.md`, `PDK-LAYOUT.md`) that apply whenever `@cpp/pdk` is installed.

**The MCP server `crime-frontend-developer-mcp` is the only source of truth for structural PDK data.** Use the tools listed in Part 4 to look up selectors, inputs, outputs, import paths, and validators. This file is a map of WHAT exists; the tools give you the exact HOW.

## Part 1 — Component catalogue

164 components, directives, and pipes detected in the live PDK. The table below is the complete index — selector, class name, and whether the component provides a FormFieldControl (marked ✦).

**For input/output/type details on any entry, call `pdk_get_component(selector)` or batch via `pdk_feature_context`.** Per-component details are intentionally NOT in a static markdown file — they come from the MCP tool to stay live and avoid truncation.

A **✦** in the Form-field column means the component provides `FormFieldControl` / `FormFieldControlV2` itself and can sit directly inside `<pdk-form-field>` without an additional directive.

### Buttons and navigation

| Selector | Class | Form-field? |
|---|---|---|
| `pdk-action-button, [pdk-action-button]` | `PdkActionButtonComponent` |  |
| `pdk-action-details` | `PdkActionDetailsComponent` |  |
| `pdk-action-body, pdk-action-title, pdk-action-options` | `PdkActionDetailsSelectorsDirective` |  |
| `pdk-arrow-link` | `PdkArrowLinkComponent` |  |
| `pdk-arrow-navigation` | `PdkArrowLinksComponent` |  |
| `[pdk-back-link]` | `PdkBackLinkComponent` |  |
| `[pdk-breadcrumb]` | `PdkBreadcrumbDirective` |  |
| `ol[pdk-breadcrumb-list]` | `PdkBreadcrumbListComponent` |  |
| `li[pdk-breadcrumb-list-item]` | `PdkBreadcrumbListItemDirective` |  |
| `[pdk-button]` | `PdkButtonComponent` |  |
| `pdk-button-group` | `PdkButtonGroupComponent` |  |
| `button[pdk-filter-button]` | `PdkFilterButtonComponent` |  |
| `pdk-pager` | `PdkPagerComponent` |  |
| `pdk-pagination` | `PdkPaginationComponent` |  |
| `nav[pdk-service-nav]` | `PdkServiceNavigationComponent` |  |
| `ul[pdk-service-nav-list]` | `PdkServiceNavigationListDirective` |  |
| `li[pdk-service-nav-list-item]` | `PdkServiceNavigationListItemDirective` |  |
| `a[pdk-service-nav-list-link]` | `PdkServiceNavigationListLinkDirective` |  |

### Content widgets

| Selector | Class | Form-field? |
|---|---|---|
| `pdk-activity-indicator` | `PdkActivityIndicatorComponent` |  |
| `pdk-badge, [pdk-badge]` | `PdkBadgeComponent` |  |
| `pdk-dropdown` | `PdkDropdownComponent` |  |
| `pdk-dropdown-nav-item` | `PdkDropdownItemDirective` |  |
| `pdk-searchbar` | `PdkSearchbarComponent` | ✦ V2 |
| `pdk-search-icon` | `PdkSearchIconComponent` |  |
| `pdk-skip-link` | `PdkSkipLinkComponent` |  |
| `pdk-tag` | `PdkTagComponent` |  |

### Core utilities

| Selector | Class | Form-field? |
|---|---|---|
| `[pdk-border-colour]` | `PdkBorderColorDirective` |  |
| `pdk-container, [pdk-container]` | `PdkContainerStyleDirective` |  |
| `[pdk-fill-colour], [pdk-fill-hover-colour]` | `PdkFillColorDirective` |  |
| `[pdk-focusable]` | `PdkFocusableDirective` |  |
| `[pdk-focused]` | `PdkFocusedDirective` |  |
| `pdk-focus-trap, [pdk-focus-trap]` | `PdkFocusTrapComponent` |  |
| `pdk-interaction-container` | `PdkInteractionContainerComponent` |  |
| `[pdk-link]` | `PdkLinkDirective` |  |
| `[pdk-list]` | `PdkListDirective` |  |
| `pdk-main` | `PdkMainComponent` |  |
| `[pdk-margin], [pdk-margin-top], [pdk-margin-right], [pdk-margin-bottom], [pdk-margin-left], [pdk-margin-vertical], [pdk-margin-horizontal]` | `PdkMarginDirective` |  |
| `[pdk-mobile]` | `PdkMobileDirective` |  |
| `[pdk-padding], [pdk-padding-top], [pdk-padding-right], [pdk-padding-bottom], [pdk-padding-left], [pdk-padding-vertical], [pdk-padding-horizontal]` | `PdkPaddingDirective` |  |
| `pdk-provider` | `PdkProviderComponent` |  |
| `[pdk-section]` | `PdkSectionBreakDirective` |  |
| `[pdk-text-colour], [pdk-text-hover-colour]` | `PdkTextColorDirective` |  |
| `[pdk-typography]` | `PdkTypographyDirective` |  |
| `[pdk-visually-hidden]` | `PdkVisuallyHiddenDirective` |  |

### Form controls and field wrappers

| Selector | Class | Form-field? |
|---|---|---|
| `[addressLine]` | `PdkAddressLineValidatorDirective` |  |
| `pdk-autosuggest` | `PdkAutosuggestComponent` | ✦ V2 |
| `pdk-autosuggest-lite` | `PdkAutosuggestLiteComponent` | ✦ V2 |
| `pdk-autosuggest-option` | `PdkAutosuggestOptionComponent` |  |
| `pdk-autosuggest-section-title` | `PdkAutosuggestSectionTitleComponent` |  |
| `pdk-character-count` | `PdkCharacterCountComponent` |  |
| `pdk-checkbox` | `PdkCheckboxComponent` | ✦ V1 |
| `pdk-checkbox-conditional` | `PdkCheckboxConditionalComponent` |  |
| `pdk-checkbox-group` | `PdkCheckboxGroupComponent` | ✦ V1 |
| `pdk-currency-input` | `PdkCurrencyInputComponent` | ✦ V1 |
| `pdk-date-input` | `PdkDateInputComponent` | ✦ V1 |
| `pdk-date-picker` | `PdkDatePickerComponent` |  |
| `pdk-date-picker-day` | `PdkDatePickerDayComponent` |  |
| `pdk-date-picker-filter` | `PdkDatePickerFilterComponent` |  |
| `pdk-date-picker-grid` | `PdkDatePickerGridComponent` |  |
| `pdk-date-picker-icon` | `PdkDatePickerIconComponent` |  |
| `pdk-date-picker-input` | `PdkDatePickerInputComponent` | ✦ V1 |
| `pdk-date-picker-navigation` | `PdkDatePickerNavigationComponent` |  |
| `pdk-date-picker-toggle` | `PdkDatePickerToggleComponent` |  |
| `pdk-date-picker-year` | `PdkDatePickerYearComponent` |  |
| `pdk-date-picker-year-grid` | `PdkDatePickerYearGridComponent` |  |
| `[email]` | `PdkEmailValidatorDirective` |  |
| `[pdk-error-message], pdk-error-message` | `PdkErrorMessageComponent` |  |
| `pdk-error-summary` | `PdkErrorSummaryComponent` |  |
| `fieldset[pdk-fieldset]` | `PdkFieldsetComponent` |  |
| `legend[pdk-legend]` | `PdkFieldsetLegendDirective` |  |
| `[pdk-file-input]` | `PdkFileInputComponent` | ✦ V1 |
| `form[pdk-form], [formGroup][pdk-form]` | `PdkFormComponent` |  |
| `pdk-form-field` | `PdkFormFieldComponent` |  |
| `pdk-form-group` | `PdkFormGroupComponent` |  |
| `[futureDate]` | `PdkFutureDateValidatorDirective` |  |
| `[pdk-hint], pdk-hint` | `PdkHintComponent` |  |
| `[pdk-input]` | `PdkInputComponent` |  |
| `[pdk-input], [pdk-input-width]` | `PdkInputDirective` |  |
| `[pdk-label]` | `PdkLabelComponent` |  |
| `label[pdk-label]` | `PdkLabelDirective` |  |
| `[maxCount]` | `PdkMaxCountValidatorDirective` |  |
| `[maxDate]` | `PdkMaxDateValidatorDirective` |  |
| `[maximumLength]` | `PdkMaximumLengthValidatorDirective` |  |
| `[maxValue]` | `PdkMaxValueValidatorDirective` |  |
| `[minCount]` | `PdkMinCountValidatorDirective` |  |
| `[minDate]` | `PdkMinDateValidatorDirective` |  |
| `[minValue]` | `PdkMinValueValidatorDirective` |  |
| `pdk-multi-select` | `PdkMultiSelectComponent` | ✦ V2 |
| `[number]` | `PdkNumberValidatorDirective` |  |
| `pdk-password-input, [pdk-password-input]` | `PdkPasswordInputComponent` | ✦ V1 |
| `[pastDate]` | `PdkPastDateValidatorDirective` |  |
| `[postcode]` | `PdkPostcodeValidatorDirective` |  |
| `pdk-radio-button` | `PdkRadioButtonComponent` |  |
| `pdk-radio-conditional` | `PdkRadioConditionalComponent` |  |
| `pdk-radio-group` | `PdkRadioGroupComponent` | ✦ V1 |
| `textarea[pdk-resize]` | `PdkResizeDirective` |  |
| `pdk-rich-text-input` | `PdkRichTextInputComponent` | ✦ V1 |
| `pdk-select` | `PdkSelectComponent` | ✦ V2 |
| `[pdk-text-input]` | `PdkTextInputDirective` | ✦ V1 |
| `pdk-time-input` | `PdkTimeInputComponent` | ✦ V2 |
| `[validator]` | `PdkValidatorDirective` |  |
| `[weekDate]` | `PdkWeekDateValidatorDirective` |  |

### Layout and structure

| Selector | Class | Form-field? |
|---|---|---|
| `pdk-accordion` | `PdkAccordionComponent` |  |
| `pdk-accordion-item` | `PdkAccordionItemComponent` |  |
| `pdk-alert` | `PdkAlertComponent` |  |
| `pdk-collapsable` | `PdkCollapsableComponent` |  |
| `pdk-collapse, [pdk-collapse]` | `PdkCollapseComponent` |  |
| `pdk-context-panel` | `PdkContextPanelComponent` |  |
| `pdk-cookie-banner` | `PdkCookieBannerComponent` |  |
| `pdk-cookie-banner-content` | `PdkCookieBannerContentComponent` |  |
| `pdk-cookie-message` | `PdkCookieMessageComponent` |  |
| `details[pdk-details]` | `PdkDetailsComponent` |  |
| `summary` | `PdkDetailsSummaryComponent` |  |
| `pdk-details-text, pdk-details-content` | `PdkDetailsTextDirective` |  |
| `pdk-divider` | `PdkDividerComponent` |  |
| `pdk-document-icon` | `PdkDocumentIconComponent` |  |
| `button[pdk-faux-details]` | `PdkFauxDetailsComponent` |  |
| `pdk-file-download-icon` | `PdkFileDownloadIconComponent` |  |
| `pdk-foldable-text, [pdk-foldable-text]` | `PdkFoldableTextComponent` |  |
| `pdk-footer` | `PdkFooterComponent` |  |
| `a[pdk-footer-link]` | `PdkFooterLinkDirective` |  |
| `pdk-footer-list` | `PdkFooterListComponent` |  |
| `pdk-footer-list-item` | `PdkFooterListItemComponent` |  |
| `pdk-footer-meta` | `PdkFooterMetaComponent` |  |
| `pdk-grid, [pdk-grid]` | `PdkGridComponent` |  |
| `pdk-header` | `PdkHeaderComponent` |  |
| `a[pdk-header-link]` | `PdkHeaderLinkDirective` |  |
| `pdk-header-nav` | `PdkHeaderNavComponent` |  |
| `pdk-header-nav-item` | `PdkHeaderNavItemDirective` |  |
| `[pdk-header-title]` | `PdkHeaderTitleComponent` |  |
| `pdk-inset-text` | `PdkInsetTextComponent` |  |
| `pdk-masthead` | `PdkMastheadComponent` |  |
| `pdk-notification-banner` | `PdkNotificationBannerComponent` |  |
| `a[pdk-notification-banner-link]` | `PdkNotificationBannerLinkDirective` |  |
| `pdk-page-header, [pdk-page-header]` | `PdkPageHeaderComponent` |  |
| `pdk-page-header-content, [pdk-page-header-content]` | `PdkPageHeaderContentComponent` |  |
| `pdk-page-header-nav, [pdk-page-header-nav]` | `PdkPageHeaderNavDirective` |  |
| `pdk-page-header-nav-item, [pdk-page-header-nav-item]` | `PdkPageHeaderNavItemDirective` |  |
| `pdk-panel` | `PdkPanelComponent` |  |
| `pdk-phase-banner` | `PdkPhaseBannerComponent` |  |
| `pdk-related` | `PdkRelatedComponent` |  |
| `pdk-sortable-header, [pdk-sortable-header]` | `PdkSortableHeaderComponent` |  |
| `pdk-summary-item` | `PdkSummaryItemComponent` |  |
| `dd[pdk-summary-list-action], dd[pdk-summary-list-actions]` | `PdkSummaryListActionsDirective` |  |
| `dl[pdk-summary-list]` | `PdkSummaryListComponent` |  |
| `div[pdk-summary-list-item]` | `PdkSummaryListItemDirective` |  |
| `dt[pdk-summary-list-key]` | `PdkSummaryListKeyDirective` |  |
| `dd[pdk-summary-list-value]` | `PdkSummaryListValueDirective` |  |
| `pdk-tab` | `PdkTabComponent` |  |
| `pdk-tab-heading` | `PdkTabHeadingComponent` |  |
| `tbody[pdk-table-body]` | `PdkTableBodyDirective` |  |
| `caption[pdk-table-caption]` | `PdkTableCaptionDirective` |  |
| `td[pdk-table-cell]` | `PdkTableCellDirective` |  |
| `table[pdk-table]` | `PdkTableComponent` |  |
| `thead[pdk-table-head]` | `PdkTableHeadDirective` |  |
| `th[pdk-table-header]` | `PdkTableHeaderDirective` |  |
| `tr[pdk-table-row]` | `PdkTableRowDirective` |  |
| `pdk-tabs-container` | `PdkTabsContainerComponent` |  |
| `pdk-tabs` | `PdkTabsetComponent` |  |
| `a[pdk-tabs-link]` | `PdkTabsLinkDirective` |  |
| `pdk-tabs-navigation` | `PdkTabsNavigationComponent` |  |
| `pdk-tabs-nav-item` | `PdkTabsNavItemDirective` |  |
| `pdk-warning-text` | `PdkWarningTextComponent` |  |

### Pipes

| Selector | Class | Form-field? |
|---|---|---|
| `—` | `PdkSanitizePipe` |  |

## Part 2 — Import reference (live from source)

**Every PDK class is exported from `@cpp/pdk`**. The idiomatic import depends on whether the class belongs to a const-array collection:

- **Const-array members** — `import { PdkForm } from '@cpp/pdk'` then `imports: [PdkForm]` in a standalone component's imports array.
- **Direct exports only** — `import { PdkSomeClass } from '@cpp/pdk'` then `imports: [PdkSomeClass]`

**No spread operator is needed.** Angular flattens nested arrays in the `imports: []` of a standalone component automatically (since v14), so `imports: [PdkForm]` is correct and idiomatic. The spread form `imports: [...PdkForm]` also works but is unnecessary boilerplate. The spread is only relevant inside an NgModule.imports — which modern PDK apps rarely use.

Most PDK classes are both: the const array is the convention, but direct import also works. Call `pdk_get_component` or `pdk_feature_context` to get the exact `importAs` for any class.

Available const arrays, alphabetised:

- `PdkAccordion` — 2 members (PdkAccordionComponent, PdkAccordionItemComponent)
- `PdkAction` — 3 members (PdkActionButtonComponent, PdkActionDetailsComponent, PdkActionDetailsSelectorsDirective)
- `PdkActivityIndicator` — 1 members (PdkActivityIndicatorComponent)
- `PdkArrowLinks` — 2 members (PdkArrowLinksComponent, PdkArrowLinkComponent)
- `PdkAutosuggest` — 4 members (PdkAutosuggestComponent, PdkAutosuggestLiteComponent, PdkAutosuggestOptionComponent, …)
- `PdkBackLink` — 2 members (PdkBackLinkComponent, PdkBackLinkDirective)
- `PdkBadge` — 2 members (PdkBadgeComponent, PdkBadgeDirective)
- `PdkBreadcrumbs` — 3 members (PdkBreadcrumbListComponent, PdkBreadcrumbListItemDirective, PdkBreadcrumbDirective)
- `PdkButton` — 4 members (PdkButtonComponent, PdkButtonDirective, PdkButtonGroupComponent, …)
- `PdkCheckBox` — 3 members (PdkCheckboxComponent, PdkCheckboxGroupComponent, PdkCheckboxConditionalComponent)
- `PdkCollapsable` — 2 members (PdkCollapseComponent, PdkCollapsableComponent)
- `PdkCookieBanner` — 2 members (PdkCookieBannerComponent, PdkCookieBannerContentComponent)
- `PdkCore` — 19 members (PdkContainerStyleDirective, PdkBorderColorDirective, PdkProviderComponent, …)
- `PdkDateInput` — 6 members (PdkDateInputComponent, PdkFutureDateValidatorDirective, PdkPastDateValidatorDirective, …)
- `PdkDatePicker` — 10 members (PdkDatePickerComponent, PdkDatePickerDayComponent, PdkDatePickerFilterComponent, …)
- `PdkDetailsSummary` — 5 members (PdkDetailsComponent, PdkDetailsDirective, PdkDetailsSummaryComponent, …)
- `PdkDropdown` — 2 members (PdkDropdownComponent, PdkDropdownItemDirective)
- `PdkFileInput` — 2 members (PdkFileInputComponent, PdkFileInputDirective)
- `PdkFooter` — 5 members (PdkFooterComponent, PdkFooterLinkDirective, PdkFooterMetaComponent, …)
- `PdkForm` — 4 members (PdkFormFieldComponent, PdkFormComponent, PdkFormGroupComponent, …)
- `PdkGrid` — 2 members (PdkGridComponent, PdkGridDirective)
- `PdkHeader` — 5 members (PdkHeaderComponent, PdkHeaderLinkDirective, PdkHeaderNavComponent, …)
- `PdkInput` — 12 members (PdkFieldsetComponent, PdkFieldsetLegendDirective, PdkInputComponent, …)
- `PdkNotificationBanner` — 2 members (PdkNotificationBannerComponent, PdkNotificationBannerLinkDirective)
- `PdkPageHeader` — 4 members (PdkPageHeaderComponent, PdkPageHeaderContentComponent, PdkPageHeaderNavDirective, …)
- `PdkRadio` — 3 members (PdkRadioButtonComponent, PdkRadioGroupComponent, PdkRadioConditionalComponent)
- `PdkSearchBar` — 2 members (PdkSearchbarComponent, PdkSearchIconComponent)
- `PdkServiceNavigation` — 4 members (PdkServiceNavigationComponent, PdkServiceNavigationListDirective, PdkServiceNavigationListItemDirective, …)
- `PdkSummaryList` — 5 members (PdkSummaryListActionsDirective, PdkSummaryListComponent, PdkSummaryListItemDirective, …)
- `PdkTable` — 8 members (PdkTableComponent, PdkTableCaptionDirective, PdkTableHeadDirective, …)
- `PdkTabs` — 7 members (PdkTabsLinkDirective, PdkTabsNavItemDirective, PdkTabsNavigationComponent, …)
- `PdkTextInput` — 5 members (PdkAddressLineValidatorDirective, PdkEmailValidatorDirective, PdkNumberValidatorDirective, …)

## Part 3 — Rules that always apply

1. **No GOV.UK classes.** The PDK wraps GOV.UK design-system patterns — use PDK components/directives, never raw `govuk-*` CSS classes.
2. **Never invent selectors or class names.** Selectors like `form[pdk-form]` and class names like `PdkErrorSummaryComponent` cannot be inferred from the component name. Query the MCP before writing any template.
3. **`booleanAttribute: true` inputs support bare-attribute form.** `<element unvisited>` is equivalent to `[unvisited]="true"`. For boolean inputs WITHOUT this flag, always use `[foo]="true"` — bare form would assign an empty string.
4. **`acceptedValues` constrain what you write.** When a summary shows `acceptedValues: ["small", "medium", "large"]`, only those values are valid for that input.

## Part 4 — MCP tools

The `crime-frontend-developer-mcp` server exposes these tools. Descriptions are generated directly from the tool definitions — they reflect the live server capability.

- **`pdk_feature_context`** — PREFERRED entry point when building a PDK form or feature. ONE-SHOT bundle returning all component summaries, validators, and import guidance in a single call — everything needed to write a PDK template without further tool calls. Use this INSTEAD of `pdk_get_components` when the task is a new feature build.
- **`pdk_list_components`** — List all PDK components, directives and pipes. Detects Angular types by reading file contents — catches files like button.ts, tag.ts etc.
- **`pdk_get_component`** — Look up a PDK component, directive or pipe by selector, class name, or filename.
- **`pdk_get_components`** — Lower-level batch fetch of multiple PDK components. For form or feature builds, prefer `pdk_feature_context` — it returns the same component data plus validators, import guidance, and examples in one call. Use `pdk_get_components` for ad-hoc research across components not tied to a feature build, or when you need raw `format: "source"` output for multiple components at once.
- **`pdk_get_template`** — Get the HTML template of a PDK component.
- **`pdk_get_exports`** — Get everything exported from the PDK public API (index/barrel files). Use to find correct import paths and exported names including undocumented exports.
- **`pdk_get_types`** — Get TypeScript interfaces, types and enums for a PDK component.
- **`pdk_get_validators`** — Standalone validator catalogue. **DO NOT CALL if you have already called `pdk_feature_context` with `includeValidators: "yes"`** — the same data is already in that response under the `validators` key. Calling both is redundant and wastes a round-trip.
- **`pdk_search`** — Search across the PDK repo for any keyword — selector, input, directive, validator etc.
- **`docs_list_all`** — List every documentation page — components, style guides, patterns, getting started guides.
- **`docs_get_page`** — Get the full content of any documentation page by name — style guides, patterns, component docs, getting started.
- **`docs_get_style_guide`** — Get all style guide and design pattern documentation — typography, colours, spacing, layout. Use before adding any custom CSS.
- **`docs_get_getting_started`** — Get setup, installation and getting started documentation. Useful for understanding required providers and bootstrap configuration.
- **`app_list_features`** — List all feature modules and pages in the application project — shows real PDK usage in a working CP application.
- **`app_get_feature`** — Get full source of a specific feature or page from the application project.
- **`app_get_form_examples`** — Find all real form implementations in the application with PDK form components and validation.
- **`pdk_diff_components`** — Compare the live PDK against the baseline snapshot committed at last `npm run generate:pdk`. Returns components added, removed, or changed (by input/output/selector/CVA) since then.

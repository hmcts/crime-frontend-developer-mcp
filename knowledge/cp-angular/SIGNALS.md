# CP Angular — Signals and Control Flow

**What this file decides:** how to write inputs, outputs, component state, effects, DOM interactions, and templates using modern Angular signal APIs. Read this for every component, container, or directive you write. Signal APIs are mandatory — there are no "legacy" exceptions.

## Rule: ComponentInputsOutputs

Use signal-based APIs only. **Never use `@Input()` or `@Output()` decorators.**

```ts
// ✅ Correct
readonly form     = input.required<FormGroup>();
readonly variant  = input<'primary' | 'secondary'>('primary');
readonly submit   = output<FormValue>();
readonly selected = model.required<string>();

// ❌ Never
@Input() form!: FormGroup;
@Output() submit = new EventEmitter<FormValue>();
```

**Rules:**
- Always declare `readonly`.
- Use `input.required<T>()` when no default value makes sense.
- Use `input<T>(defaultValue)` when a sensible default exists.
- Use `model<T>()` / `model.required<T>()` for two-way bindings.
- Access in templates by calling: `{{ form() }}`, `@if (selected(); as s) { ... }`.

---

## Rule: SignalChoice — pick the right primitive

| Primitive | Use when |
|---|---|
| `signal<T>(initial)` | Simple writable state or a static initial value |
| `computed<T>(() => ...)` | Deriving from other signals — real transformation |
| `linkedSignal<T>({ source, computation })` | Writable derived value that can also be independently set |
| `input<T>()` / `input.required<T>()` | Component input |
| `model<T>()` / `model.required<T>()` | Two-way-bound input |

### `computed()` is for derivation — not wrapping

```ts
// ❌ Wrapping a signal with no transformation — delete the computed, use the signal directly
readonly startDate = computed(() => this.store.draft.startDate());

// ✅ Real transformation
readonly displayName = computed(() => {
  const u = this.user();
  return u ? `${u.title} ${u.surname}` : '';
});
```

In a template, read the underlying signal directly: `{{ store.draft.startDate() }}`. No wrapper needed.

### `signal()` vs `linkedSignal()` — subtle but important

- `signal(initial)` — the value changes only when YOU call `.set()` / `.update()`.
- `linkedSignal({ source, computation })` — the value tracks `source` automatically AND can be overridden with `.set()`.

Use `linkedSignal` when you want a local copy of derived state that the user can then override (for example, a form's initial value populated from a store, but editable afterwards).

---

## Rule: EffectsInConstructor

Register `effect()` in the constructor. Never in `ngOnInit` and never wrapping a subscription.

```ts
constructor() {
  effect(() => {
    const user = this.user();
    if (user) this.trackAuditEvent('user_loaded', user.id);
  });
}
```

Effects run whenever any signal read inside their body changes. Do NOT use `effect()` for DOM reads — see the render-hook rules below.

---

## Rule: DOM operations — `afterNextRender` vs `afterRenderEffect`

Two rules for DOM access:

### `afterNextRender()` — runs ONCE after the first render

Use for one-time DOM setup: initialising observers, measuring element size, attaching third-party widgets. Replaces `ngAfterViewInit`.

```ts
constructor() {
  afterNextRender({
    earlyRead: () => document.querySelector<HTMLElement>('#target'),
    write: (el) => {
      if (el) {
        this.observer = new IntersectionObserver((entries) => { /* ... */ });
        this.observer.observe(el);
      }
    }
  });
}
```

### `afterRenderEffect()` — runs whenever tracked signals change, after the DOM updates

Use for DOM operations that must react to signal changes. Replaces `ngAfterViewChecked` patterns.

```ts
constructor() {
  afterRenderEffect(() => {
    const count = this.items().length;
    if (count > 0) this.listElement.nativeElement.scrollIntoView({ behavior: 'smooth' });
  });
}
```

### Picking between the three

- **`effect()`** — side effects that DON'T need the DOM
- **`afterNextRender()`** — one-time DOM setup after first render
- **`afterRenderEffect()`** — repeated DOM reactions to signal changes

Never replace one with another to "make it work" — the semantics differ and the wrong choice causes subtle bugs (over-firing, reading stale DOM, memory leaks).

---

## Rule: UseNewControlFlowSyntax

Use `@if`, `@for`, `@switch`, `@let`, `@empty` in templates. **Never use the `*ngIf`, `*ngFor`, `*ngSwitch` structural directives.**

```html
@for (item of items(); track item.id) {
  @if (item.active) {
    <cpp-item-card [item]="item" />
  }
} @empty {
  <p>No items found.</p>
}

@switch (status()) {
  @case ('loading') { <pdk-activity-indicator /> }
  @case ('error')   { <cpp-error-panel [message]="errorMessage()" /> }
  @default          { <cpp-content [data]="data()" /> }
}
```

**Rules:**
- Always include `track` in `@for`. Omitting it is a runtime error in modern Angular.
- Use a property that's stable across renders (`id`, `uuid`). Never `$index` unless you genuinely have no stable identity.
- Use `@let` to alias complex expressions once: `@let selected = items().find(i => i.id === selectedId());`
- Use `@empty` inside `@for` for the empty case — do NOT add a sibling `@if (items().length === 0)`.

---

## Rule: ObservableToSignalConversion

When an observable needs to become a signal for template use, use `toSignal()` from `@angular/core/rxjs-interop`.

```ts
import { toSignal } from '@angular/core/rxjs-interop';

// Asynchronous observable (HTTP request) — provide an initialValue
readonly items = toSignal(this.service.getItems(), { initialValue: [] });

// Synchronous observable (ActivatedRoute.params emits immediately)
readonly routeId = toSignal(this.route.params.pipe(map(p => p['id'])), { requireSync: true });
```

**Rules:**
- `requireSync: true` — use when the observable is guaranteed to emit synchronously on subscribe (e.g. `ActivatedRoute.params` on subscribe within an activated route).
- `initialValue: <fallback>` — use when the observable emits asynchronously (HTTP, WebSocket, anything network-bound).
- **Never leave both off.** `toSignal(obs)` without either option returns `Signal<T | undefined>`, forcing every consumer to handle `undefined`. Pick one explicitly.

**Do NOT use `toSignal` for NgRx Store selectors.** Use `store.selectSignal(selector)` instead — see `NGRX-STORE.md`. `toSignal(store.pipe(select(...)))` still works but is legacy and adds needless boilerplate.

**Do NOT use `toSignal` for Signal Store reads.** Signal Store exposes signals directly — just call them: `store.items()`. See `SIGNAL-STORE.md`.

---

## Rule: SignalStoreNestedPropertiesDeepSignals

When reading nested properties from a Signal Store, use the deep-signal path. **Do NOT call the parent signal first.**

```ts
// ✅ Correct — deep-signal access
store.paginatedItineraries.itineraries()

// ❌ Wrong — reads parent as signal, then accesses plain property
store.paginatedItineraries().itineraries
```

The deep form is reactive at the leaf level. The wrong form reads the whole parent every time and loses granular reactivity. See `SIGNAL-STORE.md` for the fuller store rules — this entry is here because it applies at every read-site in templates and computeds.

---

## Common mistakes — fix before committing

- `@Input()` / `@Output()` — always wrong. Signal inputs/outputs only.
- `standalone: true` — always redundant in Angular 19+. Remove it.
- `subscribe()` inside `ngOnInit` — replace with `toSignal()` or `effect()`.
- `*ngIf` / `*ngFor` — always rewrite with `@if` / `@for`.
- `@for` without `track` — runtime error. Add `track <stableProp>`.
- `computed(() => this.someSignal())` — wrapping with no transformation. Delete the wrapper.
- `ngAfterViewInit` — replace with `afterNextRender()`.

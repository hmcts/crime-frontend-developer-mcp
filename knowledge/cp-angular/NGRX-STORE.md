# CP Angular — NgRx Store

**What this file decides:** how to inject, read from, and dispatch to an NgRx classic Store (`@ngrx/store`) from a container. Applies only to projects with `@ngrx/store` in `package.json`. For Signal Store (`@ngrx/signals`), see `SIGNAL-STORE.md`.

## Injection

Containers inject the Store at the top of the class using `inject()`. Presentation components NEVER inject a Store — see `ARCHITECTURE.md`.

```ts
export class DefendantsContainer {
  readonly store = inject(Store<AppState>);
  // ...
}
```

Always type the Store with your app's state shape. Never leave it as bare `Store`.

---

## Reading state — use `selectSignal`

`@ngrx/store` v17+ exposes `selectSignal(selector)` on the Store — a direct signal-returning API. Use it. **Do NOT use `toSignal(store.pipe(select(...)))`** — that's the pre-v17 pattern and adds needless boilerplate.

```ts
export class DefendantsContainer {
  readonly store = inject(Store<AppState>);

  readonly defendants = this.store.selectSignal(getDefendants);
  readonly loading    = this.store.selectSignal(getDefendantsLoading);
  readonly error      = this.store.selectSignal(getDefendantsError);
}
```

**Rules:**
- `selectSignal` returns a signal immediately — no `requireSync` / `initialValue` decision to make.
- Consume in templates by calling: `@if (loading()) { ... }`, `@for (d of defendants(); track d.id) { ... }`.
- For non-Store observables (HTTP responses, `ActivatedRoute` params, WebSocket), use `toSignal` — see `SIGNALS.md`.

### Legacy migration

If the codebase still has `this.store.pipe(select(x))` usage, rewrite on touch:

```ts
// ❌ Legacy
readonly data = toSignal(this.store.pipe(select(getData)), { requireSync: true });

// ✅ Modern
readonly data = this.store.selectSignal(getData);
```

One-line change, same behaviour, cleaner reads at the call site.

---

## Dispatching actions

```ts
onSubmit(value: DefendantFormValue): void {
  this.store.dispatch(saveDefendant({ payload: value }));
}
```

**Rules:**
- Dispatch from container methods — never from presentation components.
- Name actions with the past-tense convention already in the project (do not invent a new convention).
- Always use the action creator function. Never pass a raw object `{ type: 'foo' }`.

---

## Where selectors and actions live

| Item | File | Location |
|---|---|---|
| Selectors | `<feature>.selectors.ts` | `feature/store/` or project-specific |
| Actions | `<feature>.actions.ts` | same as above |
| Reducers | `<feature>.reducer.ts` | same as above |
| Effects | `<feature>.effects.ts` | same as above |

Do not create a new store structure if one already exists for the feature. Always check the feature folder first.

---

## Rule: DoNotAssumeStoreShape

Before writing any selector call or action dispatch, check the actual store shape in the project. **Do NOT invent selector names or action names** based on what seems plausible.

- Existing selectors: `getDefendants`, `getDefendantsLoading`, `getDefendantsError` — look these up, don't guess
- Existing actions: `loadDefendants`, `loadDefendantsSuccess`, `loadDefendantsFailure` — look these up, don't guess

If a needed selector or action doesn't exist, flag it to the developer and ask whether to add it. Do not silently create new store entries.

---

## Effects — when to write one

Write an effect when a dispatched action triggers an async operation (HTTP call, navigation, side effect) that itself dispatches one or more resulting actions. Do NOT write an effect for purely synchronous reducer work.

```ts
export const loadDefendants$ = createEffect(
  (actions$ = inject(Actions), service = inject(DefendantService)) =>
    actions$.pipe(
      ofType(loadDefendants),
      switchMap(() =>
        service.getAll().pipe(
          map((defendants) => loadDefendantsSuccess({ defendants })),
          catchError((error) => of(loadDefendantsFailure({ error })))
        )
      )
    ),
  { functional: true }
);
```

**Rules:**
- Always use functional effects (`createEffect(..., { functional: true })`) — never class-based.
- Inject `Actions` and any services via `inject()` inside the factory.
- Every effect that can fail must have a `catchError` branch dispatching a failure action.

---

## Providing the Store at app bootstrap

```ts
export const appConfig: ApplicationConfig = {
  providers: [
    provideStore(reducers, { runtimeChecks: {} }),
    provideEffects([/* functional effects */]),
    // ...
  ]
};
```

Never use `StoreModule.forRoot()` or `EffectsModule.forRoot()` — both are module-based and deprecated in modern Angular patterns.

---

## Common mistakes — fix before committing

- `this.store.pipe(select(...))` consumed in a template with `| async` — replace with `store.selectSignal(...)`.
- `toSignal(this.store.pipe(select(...)), { requireSync: true })` — legacy. Replace with `store.selectSignal(...)`.
- Raw action objects `this.store.dispatch({ type: 'LOAD_DEFENDANTS' })` — always use the action creator function.
- New selectors invented without checking what exists — look up first, then add if missing.
- Class-based effects — rewrite as functional.
- `StoreModule.forRoot()` / `EffectsModule.forRoot()` in the app config — replace with `provideStore()` / `provideEffects()`.

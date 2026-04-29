# CP Angular — Signal Store

**What this file decides:** how to write `signalStore`, how to structure reusable `signalStoreFeature` functions, how to wire feature dependencies, and how to read nested state from templates and computeds. Applies only to projects with `@ngrx/signals` in `package.json`. For classic NgRx Store (`@ngrx/store`), see `NGRX-STORE.md`.

## The two shapes

- `signalStore(...)` — the actual store class you inject into a container. Exactly one per feature (or per routed section).
- `signalStoreFeature(...)` — a reusable chunk of state + methods assembled inside a `signalStore`. Multiple features compose into one store.

**Use `signalStoreFeature` for anything reusable.** Use `signalStore` only at the composition site.

---

## Rule: SignalStoreFeatureTargetStore

**Before adding or modifying a Signal Store feature, you MUST confirm which existing `signalStore(...)` declaration the feature attaches to.** Ask the developer by name — do not guess from file naming or folder proximity. Projects use a mix of `.store.ts`, `.signal.ts`, and other suffixes, and two features named similarly may belong to different stores.

If the developer says "add it to the itinerary store," find the exact file they mean (likely using `Glob` or `Grep` for `signalStore(`) and confirm the match before editing. Writing a feature against the wrong store is silent breakage — the code compiles, runs, and produces wrong state.

---

## Rule: SignalStoreFeatureStructure

A feature MUST use `signalStoreFeature()` with the slots it needs, from `@ngrx/signals`.

```ts
import { signalStoreFeature, withState, withComputed, withMethods, patchState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';

export function withDefendants(requestStatusStore: RequestStatusStore) {
  return signalStoreFeature(
    withState<DefendantsState>(initialState),

    withComputed(({ defendants, selectedId }) => ({
      selectedDefendant: computed(() =>
        defendants().find((d) => d.id === selectedId())
      ),
      hasDefendants: computed(() => defendants().length > 0),
    })),

    withMethods((store, service = inject(DefendantsService)) => ({
      setSelected: (id: string) => patchState(store, () => ({ selectedId: id })),

      loadDefendants: rxMethod<{ courtId: string }>(
        pipe(
          switchMap(({ courtId }) =>
            service.getByCourt(courtId).pipe(
              tapResponse({
                next: (defendants) => patchState(store, () => ({ defendants })),
                error: (err: HttpErrorResponse) => console.error(err),
              })
            )
          )
        )
      ),
    }))
  );
}
```

**Rules:**
- Feature function name starts with `with`: `withDefendants`, `withJudiciarySelection`.
- File name: `with-<feature>.feature.ts`.
- Use `signalStoreFeature()` — NEVER `signalStore()` inside a feature definition.
- Slots: `withState`, `withComputed`, `withMethods` — order matters. `withComputed` reads state, `withMethods` reads both.
- Use `patchState(store, () => ({ ... }))` for updates — never mutate state directly.
- Use `rxMethod<T>(pipe(...))` for async operations — never subscribe inside a method.
- Use `tapResponse` for async error handling — never bare `.subscribe({ error })`.

---

## Rule: SignalStoreFeatureDependencies

When a feature depends on state, computed values, or methods from another feature, use ONE of the two patterns below. Both are valid — pick per situation.

### Pattern A — Typed input contract (preferred when the feature is reusable)

The feature declares what it REQUIRES from the host store as static type contracts. The composition stays flat — no `withFeature` wrappers, no parameters passed.

```ts
interface HostState   extends JudiciarySelectionState {}
interface HostProps   { firstSelectedJudiciary: Signal<ExtendedJudicialMember | null>; }
interface HostMethods extends Record<string, Function> {
  setSelectedJudiciary: (j: ExtendedJudicialMember[]) => void;
  handleError?: (e: HttpErrorResponse) => void;
}

// The underscore generic is a TS-workaround — see ngrx.io known-issues page
export function withJudiciarySpecialisms<_>() {
  return signalStoreFeature(
    {
      state:   type<HostState>(),
      props:   type<HostProps>(),
      methods: type<HostMethods>(),
    },
    withState(initialState),
    withComputed(({ firstSelectedJudiciary, draftSpecialisms }) => ({ /* ... */ })),
    withMethods((store) => ({ /* `store` carries host state/props/methods typed */ })),
  );
}

// Composition stays flat:
export const ManageJudicialItineraryStore = signalStore(
  withState(initialState),
  withJudiciarySelection(),
  withJudiciarySpecialisms(),     // no withFeature wrapper
);
```

**When to pick Pattern A:**
- The feature is reusable across stores that provide the same shape
- You want the feature's dependencies enforced at compile time
- You want the composition site to stay readable

### Pattern B — `withFeature` composition (preferred when the feature is bespoke to one store)

The dependency is passed in at composition time. The dependency feature must appear FIRST.

```ts
export const ManageJudicialItineraryStore = signalStore(
  withState(initialState),
  withErrorHandlerAdapter(),                                      // feature A
  withFeature((errorHandler) => withJudiciarySelection(errorHandler)),   // B depends on A
  withFeature((store) => withJudiciarySpecialisms(store)),               // C depends on A+B
);
```

**Rules for Pattern B:**
- The dependency (e.g. `withErrorHandlerAdapter`) appears BEFORE the dependent in the composition.
- `withFeature((store) => dependent(store))` — the `store` parameter carries state from ALL preceding features. Pass what the dependent needs.
- **NEVER** call `dependent(dependency())` directly — that constructs the dependency outside the composition, and its state isn't carried through.

**When to pick Pattern B:**
- The dependency needs to be actually passed as a value, not just typed
- The feature is bespoke to one store and needs explicit wiring
- You need to compose features that weren't designed with matching type contracts

### Which pattern does this project use?

Check existing features in the project before choosing. A codebase using Pattern A consistently should stay with Pattern A for new features — do not mix patterns arbitrarily. If neither pattern is established, default to Pattern A for reusable features and Pattern B for one-off compositions.

---

## Rule: SignalStoreNestedPropertiesDeepSignals

When reading nested properties, always use the deep-signal path. **Do NOT call the parent signal first.**

```ts
// ✅ Deep-signal access — reactive at the leaf
store.paginatedItineraries.itineraries()

// ❌ Calls parent as signal, then accesses plain property — loses leaf reactivity
store.paginatedItineraries().itineraries
```

This rule also appears in `SIGNALS.md` because it applies at every read site in templates and computeds. Both files state it; fix on sight.

### `computed()` that just wraps a deep signal — delete it

```ts
// ❌ Wrapping with no transformation
readonly startDate = computed(() => this.store.draft.startDate());

// ✅ Read directly in the template: {{ store.draft.startDate() }}
```

---

## Rule: SignalStoreInjection

Containers inject the Signal Store directly:

```ts
export class ItineraryContainer {
  readonly store = inject(ManageJudicialItineraryStore);

  readonly itineraries = this.store.paginatedItineraries.itineraries;   // reference the signal
  // OR read inline in the template: @for (i of store.paginatedItineraries.itineraries(); track i.id) { ... }
}
```

**Presentation components NEVER inject a Signal Store.** Pass the data they need in via signal inputs. See `ARCHITECTURE.md`.

---

## Providing the store

Provide the store at the route level when its lifecycle should match the route entry (common case):

```ts
{
  path: 'itinerary/:id',
  providers: [ManageJudicialItineraryStore],
  loadChildren: () => import('./itinerary.routes').then((m) => m.itineraryRoutes),
}
```

All child components under `itinerary/:id` inject the same instance. Navigating away and back creates a fresh store instance.

For an app-lifetime store, declare `providedIn: 'root'` on the store class instead of a route provider.

See `ROUTING.md` rule `DoNotAssumeRouteScopedProviders` — DO NOT add the store to a child component's `providers` if a parent route already provides it. This is the single most common "my store is empty mid-session" bug.

---

## Common mistakes — fix before committing

- `store.paginatedItineraries().itineraries` — always use `store.paginatedItineraries.itineraries()`.
- `computed(() => this.store.someSignal())` — delete the wrapper; read the signal directly.
- `signalStoreFeature` being called `signalStore` by mistake — check imports and decorators.
- Feature defined without the `with` prefix on the function name — rename.
- Mixing Pattern A and Pattern B dependency wiring in the same store — pick one and stay consistent.
- `dependentFeature(dependencyFeature())` — invalid in Pattern B, rewrite as `withFeature((store) => dependentFeature(store))`.
- Pattern A feature without the `type<State>() / type<Props>() / type<Methods>()` input contract — the contract is the whole point of the pattern; add it.
- Bare `.subscribe()` inside a method — rewrite with `rxMethod` + `tapResponse`.
- Store added to a child component's `providers` when already provided by a parent route — remove the duplicate.

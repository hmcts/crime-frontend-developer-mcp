# CP Angular — Routing

**What this file decides:** how to wire container components to routes, how to attach guards, and where providers belong in the route hierarchy. Read this when creating a routed container, adding a guard, or debugging missing-provider errors.

## Rule: AddComponentToRouting

**Always use `loadComponent()` for feature routes.** Never use the `component` property for lazy-loaded feature containers.

```ts
// ✅ Feature container
{
  path: 'defendants',
  loadComponent: () =>
    import('./containers/defendants/defendants.container').then(m => m.DefendantsContainer)
}

// ✅ Feature with child routes — use loadChildren + separate routes file
{
  path: 'defendants',
  loadChildren: () =>
    import('./containers/defendants/defendants.routes').then(m => m.defendantsRoutes)
}

// ❌ Eager-loaded component — blocks initial bundle
{ path: 'defendants', component: DefendantsContainer }
```

When a route has multiple children, MUST create a separate routes file with `loadChildren`. NEVER use an inline `children: [...]` array on a feature route.

---

## Rule: FunctionalGuards

**Always write functional guards.** Never use class-based guards with `implements CanActivate`.

```ts
// ✅ Functional guard
export const defendantDataGuard: CanActivateFn = (route, state) => {
  const store = inject(Store<AppState>);
  const router = inject(Router);
  return store.pipe(
    select(getDefendantData),
    take(1),
    map(data => data ? true : router.createUrlTree(['/error']))
  );
};

// ❌ Class-based guard
@Injectable({ providedIn: 'root' })
export class DefendantDataGuard implements CanActivate { /* ... */ }
```

Apply in the route directly:

```ts
{
  path: 'defendants/:id',
  canActivate: [defendantDataGuard],
  loadComponent: () => import('./defendants-detail.container').then(m => m.DefendantsDetailContainer)
}
```

**Do NOT add functional guards to `providers`.** They are functions, not providers. Doing so causes runtime errors.

### Converting legacy class guards

If the codebase has a class-based guard that can't be rewritten immediately, use `functionalGuardsFactory` from `@cpp/core` at the route level:

```ts
{
  path: 'legacy',
  canActivate: functionalGuardsFactory(AuthGuard, DataGuard),
  loadComponent: () => import('./legacy.container').then(m => m.LegacyContainer)
}
```

---

## Rule: DoNotAssumeRouteScopedProviders

**Before adding any provider to a component's `providers` array, check the route hierarchy first.**

If a provider (Signal Store, service) is already declared on a parent route, child components inherit it automatically. Adding a duplicate creates a NEW instance and loses the parent route's state — this is the single most common "my store is empty but I KNOW I set it" bug.

```ts
// Parent route owns the store
{
  path: 'manage-itinerary/:id',
  providers: [ManageJudicialItineraryStore],
  loadChildren: () => import('./manage-itinerary.routes').then(m => m.itineraryRoutes)
}

// ✅ Child container inherits
@Component({ selector: 'cpp-add-specialisms', template: '...' })
export class AddSpecialismsContainer {
  readonly store = inject(ManageJudicialItineraryStore);   // same instance as the parent
}

// ❌ Child container creates a fresh instance — loses parent state
@Component({
  selector: 'cpp-add-specialisms',
  providers: [ManageJudicialItineraryStore],   // DON'T
  template: '...'
})
```

**Check order** when deciding where a provider belongs:

1. Is it `providedIn: 'root'`? — if yes, never add it anywhere else
2. Is it declared on a parent route's `providers`? — if yes, inherit it, do not duplicate
3. Is it declared on a parent component's `providers`? — same principle, inherit
4. Only if it's not found at any level above, add it to the current route's `providers`

When in doubt, ask the developer. Do not add a provider speculatively.

---

## Route-scoped providers — the correct pattern

When a feature needs its own store instance per route entry (for example, editing a specific item, where the store state is keyed to the route param):

```ts
{
  path: 'itinerary/:id',
  providers: [ManageJudicialItineraryStore],          // one store per route entry
  loadChildren: () => import('./itinerary.routes').then(m => m.itineraryRoutes)
}
```

All child components under `itinerary/:id` inject the same store instance. A different `/itinerary/42` route entry gets its own fresh instance.

If the store should instead persist across routes, use `providedIn: 'root'` on the store class — never in a route's providers.

---

## Route file naming

- Feature-level routes: `<feature>.routes.ts` — exports a `const <feature>Routes: Routes = [...]`
- App-level routes: `app.routes.ts` — exports `appRoutes: Routes`

Route files live alongside the containers they route to, typically in `feature/containers/`.

---

## Common mistakes — fix before committing

- `component: MyContainer` on a feature route — always use `loadComponent`.
- Class-based guard with `implements CanActivate` — rewrite as functional.
- Functional guard in a component's `providers` — remove it; functional guards are called, not provided.
- Inline `children: [...]` on a feature route — extract to a routes file with `loadChildren`.
- Duplicate store in a child component's `providers` when the parent route already provides it — remove the duplicate, inject the parent's instance.

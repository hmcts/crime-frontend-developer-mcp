Set up the bootstrap configuration for a new CP Angular application.

Read `~/crime-frontend-claude/cp-angular/PDK-LAYOUT.md` Part 2 before starting.

---

Spawn cp-app-setup agent to configure: **$ARGUMENTS**

---

The agent will:
1. Check `@cpp/application` and `@cpp/pdk` are in `package.json`
2. Generate `app.config.ts` with `provideCPPApplicationEnvironment()` — once, at root
3. Generate `app.component.ts` with `CppApplicationLayoutComponent` and `<router-outlet />`
4. Configure root routing with lazy-loaded feature containers
5. Warn about anything that should NOT be added separately (header, footer, phase-banner etc)

Use this when starting a new CP application — not for feature work.

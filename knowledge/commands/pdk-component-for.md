Find the correct PDK component or directive for a UI requirement.

---

Spawn cp-component-selector agent: **$ARGUMENTS**

The agent searches live PDK source, checks documented AND undocumented exports, returns:
- Exact selector from `@Component` source (not the class name)
- Correct HTML usage — e.g. `<form pdk-form>` not `<pdk-form>`, `<dl pdk-summary-list>` not `<pdk-summary-list>`
- Import const array and key inputs

Do NOT implement until agent confirms the correct selector and usage.

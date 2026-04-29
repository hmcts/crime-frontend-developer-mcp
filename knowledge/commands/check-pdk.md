Verify whether a PDK component, directive, validator or pattern exists before creating any custom implementation.

Read `~/crime-frontend-claude/cp-angular/PDK.md` Part 1 before starting.

---

Spawn cp-pdk-checker agent: check whether **$ARGUMENTS** exists in the PDK.

---

**If FOUND:** show import, selector, usage example. ⛔ Custom not permitted.
**If NOT FOUND:** confirm all checks done. ✅ Custom permitted — add code comment.

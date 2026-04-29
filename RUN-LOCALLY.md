# Run Locally -- `@hmcts/crime-frontend-developer-mcp`

This document walks you through setting up the plugin on your local
machine for testing or contributing. After completing it you will
have a working dev-mode MCP server listening on `localhost:3000`,
your Claude Code installation connected to it, and a worked example
(the witness register) ready to run.

If something goes wrong at any step, the [Troubleshooting](#troubleshooting)
section at the bottom covers the failure modes seen so far.

## Contents

1. [Prerequisites](#1-prerequisites)
2. [Install the register first](#2-install-the-register-first)
3. [Clone and install this plugin](#3-clone-and-install-this-plugin)
4. [Generate the PDK knowledge](#4-generate-the-pdk-knowledge)
5. [Start the server in dev mode](#5-start-the-server-in-dev-mode)
6. [Connect Claude Code to the server](#6-connect-claude-code-to-the-server)
7. [Run the witness register exercise](#7-run-the-witness-register-exercise)
8. [Iterate on rules and tools](#8-iterate-on-rules-and-tools)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. Prerequisites

You need:

- **Node.js 20** or later. Verify with `node --version`.
- **`gh` CLI** installed and authenticated. The plugin uses `gh auth
  token` as the GitHub credential source in dev mode. Install via
  `brew install gh` (macOS), `apt install gh` (Linux), or download
  from cli.github.com (Windows). Then run `gh auth login` once.
- **Read access to `hmcts/cpp-ui-pdk2`** through your GitHub identity.
  The plugin will fetch PDK source through your `gh` token.
- **Claude Code** installed. Available from
  https://claude.com/claude-code.
- **Git** with reasonable command-line familiarity.

You do **not** need:

- Docker
- Any GitHub OAuth App credentials (those are only for hosted prod;
  dev mode runs without OAuth)
- Any HMCTS-internal infrastructure access
- A pre-existing CP Angular project (you'll be running the witness
  register exercise inside one, but you can make a fresh one)

## 2. The register dependency

The plugin depends on `@hmcts/crime-mcp-register`. For this initial
release the register is shipped **bundled as a tarball alongside this
plugin**, so you do NOT need to clone or build the register
separately for normal use. Future iterations will publish the
register to npm under the `@hmcts` scope, at which point this
dependency becomes a regular npm install with no manual handling.

For most local-development use, skip to section 3 -- the plugin's
`npm install` resolves the register from the bundled tarball
automatically.

### Alternative: build the register from source

If you want to inspect, modify, or contribute to the register, you
can clone and build it locally instead of using the bundled tarball.
Two ways:

**Option A -- pack and install:**

```bash
mkdir -p ~/work/crime-mcp
cd ~/work/crime-mcp
git clone https://github.com/hmcts/crime-mcp-register.git
cd crime-mcp-register
npm install
npm run build
npm pack                            # produces hmcts-crime-mcp-register-<version>.tgz
```

Then point the plugin's `package.json` at that tarball:

```json
"crime-mcp-register": "file:/absolute/path/to/hmcts-crime-mcp-register-0.1.0-beta.0.tgz"
```

**Option B -- point at the dist folder directly:**

```bash
mkdir -p ~/work/crime-mcp
cd ~/work/crime-mcp
git clone https://github.com/hmcts/crime-mcp-register.git
cd crime-mcp-register
npm install
npm run build
```

Then in the plugin's `package.json`:

```json
"crime-mcp-register": "file:../crime-mcp-register"
```

(This is what `package.json` ships with by default for sibling
development. Both repos must live in sibling directories for this to
work.)

If you don't have access to the register's source repository, the
bundled tarball is the recommended path -- you don't need register
source to run the plugin.

## 3. Clone and install this plugin

```bash
mkdir -p ~/work/crime-mcp
cd ~/work/crime-mcp
git clone https://github.com/hmcts/crime-frontend-developer-mcp.git
cd crime-frontend-developer-mcp
npm install
npm run build
```

The build runs the TypeScript compiler. You'll see `dist/` populate
with the compiled JavaScript and type declarations. There may be one
unrelated TypeScript warning about `pdk-tools.ts` line 493 -- it is
a known pre-existing warning that does not affect functionality and
will be fixed in a near-term release. Other errors are real; ask if
you see one not listed in [Troubleshooting](#9-troubleshooting).

Verify:

```bash
ls dist/src/index.js                # should exist
```

## 4. Generate the PDK knowledge

The plugin's `knowledge/` folder contains both committed-to-git rule
files (CLAUDE.md, ARCHITECTURE.md, GATES.md, etc.) and auto-generated
PDK reference content (PDK.md, PDK-FORMS.md, components-snapshot.json).
The auto-generated files come from a script that walks live PDK source
through the same AST extractors the runtime tools use.

Run the generator now:

```bash
npm run generate:pdk
```

This:

- Fetches the latest PDK source from `hmcts/cpp-ui-pdk2`
- Walks every component, validator, and type through the AST extractors
- Writes `knowledge/PDK.md`, `knowledge/PDK-FORMS.md`,
  `knowledge/PDK-COMPONENTS.md`, `knowledge/version.json`, and
  `knowledge/components-snapshot.json`
- Reports anything that changed

It takes ~5--10 seconds. The first run may be slower as the GitHub
client warms its tree cache.

Verify the result:

```bash
cat knowledge/version.json          # should show a hash and a recent generated timestamp
ls knowledge/cp-angular/            # PDK.md, PDK-FORMS.md, etc. should be there
```

If `npm run generate:pdk` errors out, your `gh` CLI authentication is
the most likely cause. Run `gh auth status` -- you should see "Logged
in to github.com." If not, `gh auth login`. See
[Troubleshooting](#9-troubleshooting) for other failure modes.

## 5. Start the server in dev mode

```bash
CRIME_MCP_MODE=dev npm run dev
```

You should see something like:

```
[crime-frontend-developer-mcp] OAuth disabled -- set GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET, OAUTH_BASE_URL to enable
[sse-server] listening on http://127.0.0.1:3000/sse
[crime-frontend-developer-mcp] v1.0.0 running
```

Three things are happening:

1. The server detected that no OAuth env vars are set, so it's running
   in unauthenticated dev mode.
2. SSE is listening on port 3000, loopback-only.
3. The server is ready for Claude Code to connect.

Leave this running. From here on, every Claude Code session connects
to your local server.

In a separate terminal, verify with `curl`:

```bash
curl http://localhost:3000/health
# {"status":"ok","sessions":0}

curl http://localhost:3000/version
# the version.json you generated in step 4
```

## 6. Connect Claude Code to the server

The recommended way is the Claude Code CLI:

```bash
claude mcp add crime-frontend-developer-mcp \
  --scope user \
  --transport sse \
  http://localhost:3000/sse
```

`--scope user` registers the server in your user-level Claude Code
configuration, so it is available across every project you open --
not just the working directory you ran the command from. Without
`--scope user`, the registration is project-local and won't follow
you into other projects, which is rarely what you want for an MCP
server like this.

If `claude mcp add` rejects your flags, your Claude Code version may
use slightly different syntax. Run `claude mcp add --help` for your
version's exact form, or fall back to editing the config file
directly (see below).

### Fallback: edit the config file

If you can't or don't want to use the CLI, add the server entry to
your Claude Code configuration manually.

**On macOS/Linux** -- edit `~/.claude/claude_desktop_config.json`
(or the equivalent path for the Claude Code build you have installed):

```json
{
  "mcpServers": {
    "crime-frontend-developer-mcp": {
      "type": "sse",
      "url": "http://localhost:3000/sse"
    }
  }
}
```

**On Windows** -- equivalent edit at
`%APPDATA%\Claude\claude_desktop_config.json`.

Save the file, restart Claude Code completely (close all windows,
reopen).

When Claude Code reconnects, you should see the plugin's instructions
field reach Claude (the developer doesn't see this directly, but on
the next assistant turn, Claude will execute the first-action sequence:
read the install marker, decide whether to set up the workspace).

## 7. Run the witness register exercise

The repository ships an exercise prompt at
[EXERCISE-WITNESS-REGISTER.md](./EXERCISE-WITNESS-REGISTER.md). It is
the canonical demo prompt for verifying the plugin works end-to-end.

**Prerequisite:** open Claude Code in a working directory that is a
CP Angular project where PDK is used. If you don't have one, the
recommended path is to clone an existing CP Angular project; a
fresh-from-scratch Angular workspace will work but won't exercise
PDK-specific rules.

The exercise spec is written so the same prompt can be run against any
suitable project. You won't have to modify it -- just paste the prompt
into a fresh Claude Code session in that project.

In Claude Code:

1. Open the project where you want the exercise built (`cd
   <your-cp-angular-project>` then start Claude Code there)
2. On first message, Claude will read the install marker -- it
   doesn't exist yet, so Claude will detect "workspace not installed"
   and call `setup_workspace`
3. After ~5--8 seconds, ~24 files will be written to your home
   directory and `~/.claude/...`
4. Claude tells you to restart Claude Code
5. Restart Claude Code
6. Paste the contents of `EXERCISE-WITNESS-REGISTER.md` (everything
   from "WITNESS REGISTER -- FEATURE REQUEST" through the end of
   "Write both reports AFTER all code is written...")
7. Wait. The full exercise takes 60--90 seconds. Claude will:
   - Read GATES.md, ARCHITECTURE.md, the relevant signal-store rules
   - Run the AST-extraction tools (`pdk_list_components`,
     `pdk_search`, `pdk_feature_context`) to query PDK
   - Detect that the search panel needs a form, dispatch the
     `cp-form-builder` subagent
   - Produce ~10--12 files (model, mock data, store, pipes, components,
     containers, routes)
   - Write a structured report to your home directory describing
     every decision

Open `~/WITNESS-REGISTER-REPORT-V3.md` to read what Claude did, what
tools were called, what gaps it found, and which selector prefix it
used (should match your `angular.json`'s prefix value).

If the exercise produces a working feature on the first attempt with
~6 honest gaps in the report, the plugin is working.

## 8. Iterate on rules and tools

In dev mode, the knowledge-fetcher reads from your local filesystem
instead of GitHub. So:

**To iterate on a rule file** (e.g. `cp-angular/GATES.md`):

1. Edit the file in your local repo's `knowledge/cp-angular/` folder
2. Run `npm run generate:pdk` to recompute version.json (only needed
   if the change affects auto-generated files; pure rule edits don't)
3. In Claude Code, send any message in a session whose plugin install
   is older than your edit -- the SessionStart hook will see the hash
   mismatch and Claude will offer to update
4. Or run `update_knowledge` directly in Claude Code by typing `/`
   and selecting it

**To iterate on a tool's code:**

1. Edit the source under `src/`
2. `npm run build`
3. Restart the dev server (Ctrl-C the running `npm run dev`,
   re-run it)
4. Restart Claude Code so it gets the new tool definitions

**To debug what the SessionStart hook is doing:**

```bash
tail -f ~/.crime-frontend-developer-mcp/hook.log
```

Each session start logs an entry: which version it found locally,
which version the server reports, whether the flag was set.

## 9. Troubleshooting

### `npm run dev` errors with "Cannot find module 'crime-mcp-register'"

`npm install` did not place the register where Node could find it.

If you used the **bundled tarball** (default), check that the
tarball file actually exists at the path the plugin's `package.json`
points at, and that `npm install` completed without errors:

```bash
ls node_modules/crime-mcp-register     # should exist
cat package.json | grep crime-mcp-register   # see what dependency form is in use
```

If the dependency line points at a tarball path that doesn't exist,
either the bundled tarball wasn't shipped with your copy of the
plugin, or the path drifted. Re-run `npm install` from a fresh
clone, or fall back to the build-from-source path in section 2.

If you used the **build-from-source** path with sibling directories,
both repos must be cloned side-by-side:

```bash
cd <crime-mcp-register>
ls dist/index.js                       # confirm it built
cd <crime-frontend-developer-mcp>
ls node_modules/crime-mcp-register     # should be a symlink to ../crime-mcp-register
```

If `node_modules/crime-mcp-register` doesn't exist, run
`npm install` in the plugin again.

### `npm run generate:pdk` errors with "GitHub authentication required"

`gh` is not authenticated. Run:
```bash
gh auth status
gh auth login                       # if status is "not logged in"
```

### `npm run generate:pdk` runs but errors on a specific PDK component

The AST extractor encountered a PDK pattern it doesn't yet handle.
This is rare but real -- new Angular features (e.g. an as-yet-unseen
input form) can produce extractor failures. Open an issue with the
component name and the file path. Workaround: skip that file by
editing `src/angular/detect.ts` temporarily.

### Claude Code doesn't see the server after I add it to the config

- **Restart Claude Code completely.** Closing the window isn't enough
  on some platforms; the background process needs to terminate. On
  macOS, Cmd+Q. On Windows, exit from the system tray.
- **Verify the URL.** `http://localhost:3000/sse` must exactly match
  the address the server logged. If your dev server logged
  `http://127.0.0.1:3000/sse`, use that instead -- some Claude Code
  builds are strict.
- **Check the server is actually running.** `curl
  http://localhost:3000/health` should return JSON.

### Claude Code connects but doesn't run setup_workspace on first message

- Open `~/.claude/log/<latest>.log` (path varies by Claude Code build)
  and search for `crime-frontend-developer-mcp`. If you see
  initialization but no tool list, the server registration is
  reaching Claude Code but the tool surface isn't.
- Run `curl http://localhost:3000/health` and confirm `sessions`
  goes up by 1 when Claude Code is connected. If not, the SSE
  connection is failing.
- Check the dev server's terminal output -- you should see SSE
  connection messages when Claude Code connects.

### `setup_workspace` runs but doesn't write files I expect

Run the diagnostic prompt:

```
Read ~/.crime-frontend-developer-mcp/installed.json and tell me what's there. Then list the files under ~/.claude/agents/, ~/.claude/commands/, ~/.claude/hooks/, and ~/crime-frontend-claude/.
```

What's missing is your evidence. The most common cause is a
permissions issue on the home directory -- if `~/.claude/agents/`
isn't writable, files won't land. The tool returns `success: false`
in that case with errors in the result.

### The SessionStart hook log shows "version fetch failed"

The hook is trying to reach the dev server but can't.

- Confirm the server is running on port 3000
- Confirm `localhost:3000` is reachable from your shell:
  `curl http://localhost:3000/version`
- On Windows, the hook script's `$VersionUrl` is set at install time
  to `http://localhost:3000/version`. If you've changed ports for
  your dev server, re-run `setup_workspace` so the hook script gets
  re-written with the new URL.

### Witness register exercise produces "app-" prefix instead of project's prefix

- Open your project's `angular.json` and find the `prefix` field on
  the relevant project entry. That's the value the plugin should use.
- If Claude generated `app-` prefixes anyway, the GATES.md rule about
  selector prefix didn't apply. This shouldn't happen with current
  knowledge files -- if it does, check that
  `~/crime-frontend-claude/cp-angular/GATES.md` exists and has been
  updated by your most recent `setup_workspace` or `update_knowledge`.

### Witness register exercise dispatches no subagents

The cp-form-builder agent should fire when the search panel
contains `<form pdk-form>`. If it doesn't:

- Confirm `~/.claude/agents/cp-form-builder.md` exists
- Confirm `~/.claude/commands/new-form.md` exists  
- Confirm `~/CLAUDE.md` has the merged crime-frontend-developer-mcp
  section between the markers (look for `<!-- crime-frontend-developer-mcp:start -->`)

If any of those are missing, run `setup_workspace` again -- it
overwrites them.

### Anything else

Open an issue or ask the maintainer. Document what you ran, what
you expected, and what happened. The plugin is in active development
and your specific failure mode might be one we haven't seen yet.

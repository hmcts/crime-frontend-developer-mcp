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
- **`gh` CLI** installed and authenticated. Required regardless of how
  you run the server: `npm run generate:pdk` (section 4) is a build-
  time script that runs outside the server and uses `gh auth token`
  to fetch PDK source from `hmcts/cpp-ui-pdk2`. That requirement holds
  whether or not you run the server itself with OAuth. Install via
  `brew install gh` (macOS), `apt install gh` (Linux), or download
  from cli.github.com (Windows). Then run `gh auth login` once.
- **Read access to `hmcts/cpp-ui-pdk2`** through your GitHub identity.
  The `gh` CLI must be authenticated as an account with this access
  for the generator to work. If you also run dev mode WITH OAuth (5a),
  the GitHub account you authorise the OAuth App with also needs read
  access -- typically the same account.
- **Claude Code** installed. Available from
  https://claude.com/claude-code.
- **Git** with reasonable command-line familiarity.

You do **not** need:

- Docker
- Any HMCTS-internal infrastructure access
- NgRx Store or Signal Store installed in the target project (these
  are conditional -- the plugin detects what's there and ships
  matching rule files; an Angular + PDK project with neither still
  works)

You DO need a target project for running the plugin against. Until
v0.2.0 introduces project-agnostic setup, the plugin's gates and
rule files assume a CP Angular project -- meaning an Angular
codebase that uses (or is about to use) the PDK. In practice this
is one of:

- An existing CP Angular project at HMCTS Crime, OR
- A fresh Angular workspace with `@cpp/pdk` installed (or being
  installed as part of the work you'll do in the session)

A fresh Angular workspace WITHOUT PDK will technically connect to
the server, but the gates won't fire (the PDK Mandatory Gate skips
when `@cpp/pdk` is absent in `package.json`) and the witness
register exercise won't exercise PDK-specific routing. So if you're
spinning up a project just to test the plugin, install `@cpp/pdk`
into it before running the exercise -- otherwise you're testing the
no-PDK path, which is the trivial case.

OAuth credentials are optional in dev mode. Section 5 covers running
the server WITH OAuth (5a, recommended -- exercises the same auth
code as production) and WITHOUT OAuth (5b, quickest -- the server
falls back to your `gh` token for runtime fetches). Either way, `gh`
must be authenticated for `npm run generate:pdk`.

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

Dev mode supports **two authentication paths**, both running locally
on `localhost:3000`. Pick the one that matches your situation. They
are functionally identical from the developer's perspective once
running -- the difference is who provides the GitHub token the
server uses to fetch PDK source.

| Path | When to use | What you need |
|------|-------------|---------------|
| **5a. Dev mode with OAuth** (recommended) | You have a GitHub OAuth App for this plugin and want to exercise the same auth code that runs in production. Per-developer GitHub identity is preserved. | A GitHub OAuth App and its credentials. |
| **5b. Dev mode without OAuth** (quickest) | You don't have an OAuth App, or you want to start as fast as possible. The server falls back to your `gh` CLI token for all GitHub fetches. | `gh auth login` already run. |

Both modes serve SSE on `http://localhost:3000/sse`, expose the same
endpoints (`/health`, `/version`, `/payload/:id`), and behave
identically toward Claude Code.

### 5a. Dev mode with OAuth (preferred)

This is the recommended path: you exercise the full OAuth handshake
that runs in production, surface real authorisation errors during
development, and the server uses YOUR OAuth-issued GitHub token for
runtime fetches (not `gh`, not a shared service account). This is
identical to how the hosted production server works -- per-developer
identity, per-developer audit trail.

#### Provision the OAuth App (one-time)

In GitHub, create an OAuth App for this plugin:

1. Go to https://github.com/settings/developers (personal) or your
   org's Developer Settings if the App should belong to the org.
2. Click **OAuth Apps -> New OAuth App**.
3. Fill in:
   - **Application name**: e.g. `crime-frontend-developer-mcp (local dev)`
   - **Homepage URL**: `http://localhost:3000`
   - **Authorisation callback URL**: `http://localhost:3000/callback`
4. Register. Note the **Client ID**.
5. **Generate a new client secret** and copy it immediately -- GitHub
   only shows it once.

You can reuse the same OAuth App across local dev sessions; you only
need to redo this if you lose the secret or change your callback URL.

#### Run with OAuth credentials

Set the three required environment variables and start the server:

```bash
export CRIME_MCP_MODE=dev
export GITHUB_OAUTH_CLIENT_ID=Iv1.xxxxxxxxxxxxxxxx
export GITHUB_OAUTH_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
export OAUTH_BASE_URL=http://localhost:3000

npm run dev
```

On Windows PowerShell:

```powershell
$env:CRIME_MCP_MODE = 'dev'
$env:GITHUB_OAUTH_CLIENT_ID = 'Iv1.xxxxxxxxxxxxxxxx'
$env:GITHUB_OAUTH_CLIENT_SECRET = 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
$env:OAUTH_BASE_URL = 'http://localhost:3000'

npm run dev
```

You should see:

```
[crime-frontend-developer-mcp] OAuth enabled -- base URL: http://localhost:3000
[sse-server] listening on http://127.0.0.1:3000/sse
[crime-frontend-developer-mcp] v1.0.0 running
```

The first time Claude Code connects, your browser opens to GitHub
asking you to authorise the App. Approve once; the session persists
for as long as the dev server runs.

A few notes about the env vars:

- **`CRIME_MCP_MODE=dev`** is what makes the plugin's
  knowledge-fetcher read from your local filesystem instead of
  GitHub. Without it, the server tries to fetch knowledge files from
  the live `crime-frontend-developer-mcp` repo on GitHub -- which is
  prod behaviour, not what you want for development.
- **`OAUTH_BASE_URL`** must match exactly what you set as the
  GitHub OAuth App's authorisation callback URL's base. For dev
  this is always `http://localhost:3000` (no trailing slash).
- **The secrets must NOT be committed to git.** Either keep them in
  your shell history only (the export approach above), or put them
  in a `.env` file that is gitignored.

If you put them in a `.env` file:

```bash
# .env (gitignored)
CRIME_MCP_MODE=dev
GITHUB_OAUTH_CLIENT_ID=Iv1.xxxxxxxxxxxxxxxx
GITHUB_OAUTH_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OAUTH_BASE_URL=http://localhost:3000
```

Then load it before `npm run dev`. On Unix-like shells: `set -a;
source .env; set +a; npm run dev`. On PowerShell, install a `.env`
loader (e.g. `dotenv-cli`) and prefix the dev script.

### 5b. Dev mode without OAuth

The quickest path. The server detects no OAuth env vars and falls
back to using your `gh` CLI's token for every GitHub fetch. Useful
if you don't have an OAuth App yet, or you want to start the server
in 10 seconds without provisioning credentials.

```bash
CRIME_MCP_MODE=dev npm run dev
```

On Windows PowerShell:

```powershell
$env:CRIME_MCP_MODE = 'dev'
npm run dev
```

You should see:

```
[crime-frontend-developer-mcp] OAuth disabled -- set GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET, OAUTH_BASE_URL to enable
[sse-server] listening on http://127.0.0.1:3000/sse
[crime-frontend-developer-mcp] v1.0.0 running
```

In this mode the plugin uses `gh auth token` (your locally-cached
GitHub CLI token) for all GitHub API calls. Claude Code connects
without any OAuth handshake -- it just opens the SSE channel.

Confirm `gh auth status` shows you logged in to github.com before
starting, otherwise GitHub fetches will 401.

### 5c. Verify the server (both modes)

In a separate terminal:

```bash
curl http://localhost:3000/health
# {"status":"ok","sessions":0}

curl http://localhost:3000/version
# the version.json you generated in step 4
```

If both respond cleanly, the server is up. Leave it running. From
here on, every Claude Code session connects to your local server.

### Switching between modes

If you started in mode 5b (no OAuth) and want to switch to 5a:
stop the server (Ctrl-C), set the OAuth env vars, restart. No state
to clean up. Vice versa: unset the env vars and restart.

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

When Claude Code reconnects, the plugin's instructions field reaches
Claude. On your next message in any top-level conversation, Claude
will run the first-action sequence: read the install marker, decide
whether the workspace needs setting up, and (on a fresh machine) call
`setup_workspace` automatically.

You can simply tell Claude **"set up my workspace"** to make this
explicit, but you don't have to -- any first message in a top-level
conversation triggers the same check. If the workspace isn't installed
yet, Claude will:

1. Read your `package.json` to detect NgRx flags
2. Run `uname -s` (Mac/Linux) or recognise Windows for `clientPlatform`
3. Call `setup_workspace`
4. Curl + extract the bundle, apply the CLAUDE.md merge, register the
   SessionStart hook, delete legacy throttle markers
5. Tell you setup is complete and to restart Claude Code

After the restart, the workspace is installed and Claude has access to
GATES.md, the agents, the commands, the PDK rules. You're ready to run
the exercise (section 7).

### What to expect on the first creation prompt

When you ask Claude to build something (a form, a container, a
service, etc.), Claude will not start writing code immediately. It
runs through the gate flow first:

1. **Reads `~/crime-frontend-claude/cp-angular/GATES.md` in full.**
   This is the rule that fires before any tool call on creation tasks.
2. **Declares a task type** -- "container creation," "service creation,"
   etc. -- and confirms it via the detection rules in GATES.md.
3. **Runs project introspection** -- reads your `package.json` for
   ngrx flags, reads `angular.json` for the selector prefix, globs
   `**/*.store.ts` and route file patterns. This happens before
   asking you anything; the goal is for Claude to know what's
   already in your project so you don't have to repeat yourself.
4. **Calls `gate_intake`** with the task type plus the introspection
   results. What you see next depends on your client:

    - **CLI Claude Code 2.1.76+**: an interactive form renders --
      checkboxes for booleans, dropdowns for enum strings,
      multi-select for array-of-enum, text inputs for free-text.
      Detected paths and conventions are pre-filled as defaults. You
      fill the form, submit, and Claude proceeds to Gate 2.
    - **VS Code MCP extension** (and Claude Code older than 2.1.76):
      no form is rendered -- the extension currently auto-declines
      elicitation. The tool falls back to a structured Markdown intake
      that Claude shows you in chat. You reply with your answers in
      one message; Claude parses them and re-calls `gate_intake` with
      the answers as a JSON string for schema validation. Same
      Gate 1 spec produced either way.

5. **Claude restates the spec briefly** ("Building a container with
   external template, new Signal Store at `<path>`, route at `<path>`")
   so any misclassification is visible before code is written.
6. **Gate 2** -- Claude reads the PDK rule files for the components
   it will write directly; the agent (`cp-form-builder`, etc.) reads
   the PDK rule files for the components it will write.
7. **Gate 3** -- implementation.

If you're testing against a project where the form isn't rendering
correctly, you can verify your client environment is fine by running
the diagnostic tool directly:

> *"Please call `_test_elicitation` with no arguments. Tell me what's
> in `meta.path`, `meta.action`, and the `values` returned. Confirm
> whether you saw an interactive form."*

On CLI you should see `meta.path: "elicitation"`, the form rendered
visibly, and the values you entered come back. On VS Code you should
see `meta.path: "fallback"`, no form, and the defaults come back. The
tool has no side effects -- it's purely a probe of your client's
elicitation capability.

## 7. Run the witness register exercise

The repository ships an exercise prompt at
[EXERCISE-WITNESS-REGISTER.md](./EXERCISE-WITNESS-REGISTER.md). It is
the canonical demo prompt for verifying the plugin works end-to-end.

**Prerequisite:** open Claude Code in a working directory that is a
CP Angular project where PDK is used (i.e. `@cpp/pdk` appears in
`package.json`). If you don't have one, you have two options:

- Clone an existing CP Angular project at HMCTS Crime (recommended
  -- exercises real PDK usage)
- Spin up a fresh Angular workspace and install `@cpp/pdk` into it
  before running the exercise

A fresh Angular workspace WITHOUT `@cpp/pdk` will not exercise the
PDK Mandatory Gate or the named-element rule -- the plugin will
connect, but its core enforcement is dormant in non-PDK projects.

The exercise spec is written so the same prompt can be run against any
suitable project. You won't have to modify it -- just paste the prompt
into a fresh Claude Code session in that project.

In Claude Code:

1. Open the project where you want the exercise built (`cd
   <your-cp-angular-project>` then start Claude Code there)
2. If the workspace isn't installed yet, send any first message --
   `"set up my workspace"` is the most explicit, but anything works
   (including the exercise prompt itself; Claude will install before
   running it). Claude reads the install marker, sees it's absent,
   calls `setup_workspace`, applies the bundle, asks you to restart.
3. After the apply, ~24 files will be written to your home directory
   and `~/.claude/...`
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

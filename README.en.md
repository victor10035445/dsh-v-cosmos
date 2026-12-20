# dsh-v-cosmos · V Cosmos

[简体中文](README.md) | **English**

A galaxy visualization plugin for DSH Web — and a console for openspec proposals.

Workspaces are constellations, active proposals are stars, sessions are planets / comets,
subagents are satellites, archived changes are nebulae. Style D (HUD over a procedural
galaxy): one page answers **what my universe looks like right now** and **which proposal
to act on next**.

Purely additive: it replaces or disables nothing from the official set, and is always
read-only toward openspec artifacts (sole exception: the user-clicked "Dismiss embryo",
which deletes a single anchor).

## Features

| Capability | Description |
|---|---|
| **Galaxy view** | Constellation = workspace; star = active proposal; planet = proposal session; comet = free session; satellite = subagent; nebula = archived changes (density = count) |
| **Dual encoding** | Star color = proposal lifecycle (proto-star dashed outline / created / reviewed with seal ring / executed gold), heat = active session count; planet color = four-state session status (idle / running / pending decision / completed unread) |
| **Console** | Left proposal panel + bottom action bar: pick a proposal, then send "prompt + `@proposal dir`" into a fresh session in that workspace — optional auto-send, model binding, per-button jump-after-execution |
| **In-place actions** | Info cards: open session, archive session (running work is skipped, never stopped), dismiss embryo (two-click confirm, removes only the anchor file) |
| **Navigation** | 1.3s dive-in from a constellation chip / star, layered Esc; search filter; WASD pan (Shift boost), wheel / pinch zoom, drag-pan toggle |
| **Look & config** | Settings → Cosmos → Skins: choose from 16 samples. Hover or focus Aurora silk or Eclipse orrery to preview flowing lights and the accretion disk. Reduced motion pauses these effects. Rosé Pine remains the default. Configurable global keys and UI sizes. |
| **Split pane** | Dock Cosmos in the DSH right sidebar beside the conversation; actions keep full semantics in the same window (fresh session / explicit binding / model switch / auto-send), identically on web and desktop |
| **Zero intrusion** | Always read-only toward `openspec/` (sole write exception: the user-clicked embryo dismissal; zero-write asserted by smoke suites); no official DSH package is modified |

## Installation

Prerequisites: a running DSH web profile; Node.js and pnpm.

```bash
# 0. Get the code (any directory)
git clone <repo-url> dsh-v-cosmos
cd dsh-v-cosmos

# 1. Build (lib/ is not committed)
npm install && npm run build

# 2. Register into the web profile — edit $DSH_HOME/profiles/web/package.json:
#      dsh.profile.bundles  append  "dsh-v-cosmos"
#      dependencies         add     "dsh-v-cosmos": "link:<absolute repo path>"
pnpm install --dir "$DSH_HOME/profiles/web"

# 3. Restart the host
dsh web
```

Verify: `dsh --profile web --dump-config` should contain `- id: dsh-v-cosmos`. After the
restart, the **Cosmos** entry appears at the bottom of the sidebar. Restart the host after
upgrading the plugin.

### OpenSpec bootstrap (required on new machines)

> **Installing agent (AI), read this section first**: cosmos's cosmos-spec variant skills
> (cosmos-explore / cosmos-ff-change / cosmos-apply-change / cosmos-archive-change) reference
> the upstream openspec skill bundles through the path token `OPENSPEC_PATH` (e.g.
> `OPENSPEC_PATH/openspec-ff-change/SKILL.md`). On a fresh machine with OpenSpec missing or
> an incomplete skill set, the variants inject in a degraded shape with an "unresolved token"
> warning line and the reference chain breaks. Follow this runbook step by step and report
> each step's measured outcome when done.

1. **Detect the CLI**: run `openspec --version`. A version prints → OpenSpec is installed,
   skip to step 4; command not found → continue.
2. **Ensure Node.js ≥ 20.19.0**: run `node --version`. Missing or older → install Node.js
   LTS first (Windows: `winget install OpenJS.NodeJS.LTS` or the official installer; macOS:
   `brew install node`; Linux: distro package manager or nvm). Installing Node touches the
   global environment — **ask the user before doing it**, then reopen the shell and re-verify
   `node --version`.
3. **Install the OpenSpec CLI** (prefer npm; verify with `openspec --version` afterwards;
   "command not found" means the global bin directory is not on PATH — fix PATH first):

   ```bash
   npm install -g @fission-ai/openspec@latest
   # equivalents when another package manager is already present:
   # pnpm add -g @fission-ai/openspec@latest
   # bun add -g @fission-ai/openspec@latest
   # yarn global add @fission-ai/openspec@latest   # Yarn 1.x only
   ```

4. **Skill-bundle completeness check**: verify the skill root contains the full set of
   `openspec-*` bundles (each shaped `<name>/SKILL.md`).
   - **Minimal required set** (referenced directly by cosmos variants; any miss breaks the
     chain): `openspec-explore` / `openspec-ff-change` / `openspec-apply-change` /
     `openspec-archive-change` — **especially `openspec-ff-change/SKILL.md`**
     (cosmos-ff-change fast-forward depends on it directly);
   - **Full set** (measured against this repo's `.trae/skills/`; install all of it):
     the four above plus `openspec-new-change` / `openspec-continue-change` /
     `openspec-sync-specs` / `openspec-bulk-archive-change` / `openspec-verify-change` /
     `openspec-onboard`;
   - To fill gaps, in order: run `openspec update` in the target workspace (refresh skills
     and instructions) → if the project was never tool-initialized, run
     `openspec init --tools trae` (substitute claude / cursor etc. per the tool in use) →
     still missing → copy the missing bundles from this repo's `.trae/skills/`
     (keep the `<name>/SKILL.md` layout);
   - **Choosing the skill root**: prefer a device-level fixed directory (e.g.
     `$DSH_HOME/openspec-skills/`, holding the full `openspec-*/` set, shared by all
     workspaces); a single-workspace machine may point at the project's `.trae/skills`.
5. **Write the skills directory into cosmos config**: fill the skill root into
   `paths.openspecPath`, either of two equivalent ways:
   - edit `$DSH_HOME/dsh-v-cosmos.config.json` (`$DSH_HOME` defaults to `~/.dsh`; create the
     file when absent):

     ```json
     {
       "revision": 1,
       "paths": { "openspecPath": "<absolute skill root>", "cosmosSpecDir": null }
     }
     ```

     Editing rules: **read the existing file and merge the `paths` section; MUST NOT rewrite
     the whole file** (preserve existing `buttons` / `constellationButtons` / `warpPlan`);
     keep the existing positive-integer `revision` (new files write `1`; a missing revision
     makes the store unusable); write **UTF-8 without BOM** (never rewrite via PowerShell
     `Set-Content` pipes — a BOM breaks JSON parsing and GBK decoding silently corrupts
     non-ASCII); the plugin hot-reloads the store, so saving takes effect at once.
   - or call the shared-config API (CAS write): `PUT /api/dsh-v-cosmos/config` with body
     `{"baseRevision": <current revision>, "sections": {"paths": {"openspecPath":
     "<absolute skill root>", "cosmosSpecDir": null}}}`.

   `cosmosSpecDir` is the provider scan root for the cosmos variant skills; it falls back to
   the bundled `cosmos-spec/` and normally **needs no configuration** — set it only when the
   variants live outside the plugin package.
6. **Acceptance** (every item must pass before the bootstrap counts as done):
   - `openspec --version` prints a version;
   - `<openspecPath>/openspec-ff-change/SKILL.md` exists and is readable;
   - `GET /api/dsh-v-cosmos/config` returns `value.paths.openspecPath` equal to the skill
     root (or the Settings → Cosmos → General `openspecPath` field shows the path);
   - drive one small task through a cosmos variant skill and confirm the injected text no
     longer carries the "unresolved token" warning line.

> Degraded behaviour (stated as-is): with `openspecPath` unset the cosmos variants still
> load, but a warning line is prepended and a model copying an `OPENSPEC_PATH/…` path gets
> one corrective feedback on failure — the degradation disappears once this bootstrap is done.

## Usage

- **Entry & camera**: the sidebar "Cosmos" button opens the full page; drag to rotate
  (pan when drag-pan is on), wheel / pinch to zoom (pointer-centered), WASD to pan
  (Shift boost), Space to open the selected session.
- **Dive & back**: click a constellation chip or star to dive in; Esc is layered (back to
  galaxy → exit fullscreen → close page), the bottom-right "Back to galaxy" button does
  the same; the four global keys (back to galaxy / pan toggle / voice toggle / close page)
  are configurable in settings.
- **Proposal panel**: clicking a card selects it and flies to its star; clicking outside
  the panel clears the selection; Esc inside the panel only blurs it.
- **Action bar**: disabled until a proposal is selected. A click runs "create session →
  message = prompt + `@proposal dir` → optional auto-send → jump or stay per button
  config". The fresh session gets its own draft; existing sessions and drafts are never
  touched.
- **Proposal-level model binding**: `.state.json` may carry an optional `model`
  (`{ provider, model, reasoningEffort? }`, same shape as button bindings; see
  [cosmos-spec/CONTRACT.md](cosmos-spec/CONTRACT.md) §2). Direct action clicks, the impulse
  queue, and warp·proposal targets re-read it at ignition and resolve
  `proposal ?? button ?? session default` — a proposal binding overrides the button
  snapshot, and editing it while queued takes effect at the next ignition without
  re-enqueueing. Missing/invalid/unreadable state falls back to the button binding and is
  never blocking. Warp·embryo proto delivery is exempt (it posts into the exploration
  session, with zero `selectModel`). Star cards, impulse rows and warp rows show an
  execution-model badge `provider · model[/effort]` (evaluated in projection, hidden when
  unbound, with no new persisted fields).
  > **v1 limitations (as-is)**: badges are evaluated at projection time and may differ from
  > the ignition value only when the user edits the binding in between. There is no
  > ignition-time catalog validation (the server delivery path has no model-catalog read
  > surface): an invalid bound model surfaces through the existing `selectModel` failure —
  > a click-path failure toast (the first turn then uses the session's current default) or
  > a queued entry failing with `model-unavailable` (naming the model); the badge still
  > shows the declared binding. Preserving `model` across status backfills relies on the
  > upgraded review/apply skills (shipped in this repo). The embryo path never consumes
  > `model`; the anchor suggestion is carried by ff into the proposal-level path.
- **Impulse queue**: the "＋ Queue" button beside each action bar entry enqueues it into the
  current constellation's auto-run queue (the snapshot freezes the button config at enqueue
  time; the precondition is re-validated at launch). Panel rows can be moved up / down /
  removed, and a **failed residue can be retried** — moved back to the queue head and
  re-validated at launch. A retry never changes the pause flag: a paused queue resumes only
  via "Continue", while an unpaused queue advances naturally (launched at once when idle).
- **Stop-reason disposition** (same table for impulse and warp): an entry's settle decision
  looks at **why the host stopped the session** (`turn/end`'s `reason.kind`, with error codes
  from `agent/error` / `turn/end.reason.error`), not just at "the session stopped":

  | Stop reason | Disposition |
  |---|---|
  | `completed` | dequeue (impulse) / remove and re-review the target (warp) |
  | `max-tokens` (output truncated) | auto-continue in the same session ("继续", bounded: 3 consecutive truncations → failed + pause) |
  | quota-family codes (`QUOTA` / `ACCOUNT_QUOTA` / `ACCOUNT_SIGN_IN_REQUIRED`) | failed + pause (whole queue / warp ignition) + quota notice |
  | other `error` / `interrupted` / `blocked` / `aborted` (user) | failed + pause (no blind quota retry; user took over) |

  Failed residues carry the reason family (truncation limit / quota / turn error / user stop)
  in the diagnostic line. A host-disposed session (`aborted` with `disposed`) follows the
  existing `session-gone` path: failed, **no pause**, queue advances.

  > **Limitations (stated as-is)**: when the stop signal is unavailable (old host without
  > `session/event`/`agent/error`, or an unavailable event surface) the decision **falls back
  > to "completed"** — a defensive pause would stall healthy queues; abnormal stops are then
  > treated as completions (same as before this change) and cold reconcile is the safety net.
  > Cold-read stop reasons are only available for **live** sessions (host `SessionSummary`
  > has no such field); the `list()` fallback uses the same "signal missing" fallback. There
  > is also no reply-content-level success check: a model that ends with a natural-language
  > question and no pendingInteraction counts as completed.
- **Info cards**: planet / comet cards carry "Open session" and "Archive session"; embryo
  cards carry "Dismiss embryo"; satellites have no card.

## Configuration

| Location | Content |
|---|---|
| Settings → Cosmos | Launch mode, quick-action / constellation-action buttons, skins, interface sizes and zoom, shortcuts |
| `$DSH_HOME/dsh-v-cosmos.config.json` | Action-button shared config (`GET/PUT /api/dsh-v-cosmos/config`; CAS writes + backup rotation + hot reload) |
| `localStorage["dsh-v-cosmos:settings"]` | Page preferences (skin / pan speed / zoom focus / UI sizes / key bindings) |

Button config example:

```json
{
  "revision": 1,
  "buttons": [
    { "name": "Review", "prompt": "Please review this proposal with /cosmos-review", "autoSend": true, "newSession": true, "prepend": true },
    { "name": "Execute", "prompt": "Please run /cosmos-apply-change on tasks.md", "autoSend": false }
  ]
}
```

`name` / `prompt` required; `autoSend` defaults to `false`; `newSession` is always `true`;
`prepend` puts the prompt before the `@` reference; `model` optional
(`{ provider, model, reasoningEffort? }`, switched before sending). Up to 32 buttons.

> Upgrade note: button configs are normalized and persisted by the host half — restart
> the host after upgrading the plugin (an old host drops newly added fields).

## Data & boundaries

- **Galaxy skeleton**: the host scans each workspace's `openspec/` (`GET /scene`);
  `fs.watch` triggers incremental rescans and SSE broadcasts keep tabs in sync.
- **Session facts**: from the official mirror (`ctx.sessions.list` /
  `ctx.workspaces.list`) plus the unified session status snapshot; four-state status,
  satellite parent chains and layout are all derived client-side.
- **Proposal lifecycle**: from the contract files
  `openspec/changes/<name>/.state.json` and `openspec/pending-changes/<slug>.json`
  (missing / invalid falls back to "created"); they travel with the proposal directory
  across devices. Contract definition: [cosmos-spec/CONTRACT.md](cosmos-spec/CONTRACT.md).
- **Session↔proposal association**: stored in `$DSH_HOME/storages/dsh-v-cosmos.json`;
  explicit binding wins (declared by skills and the button pipeline), heuristics
  (`@<proposal directory>` assignment reference in user-side messages / unique idle
  active session within ±30min of the directory) fall back; archiving a session prunes
  its edges, archiving a proposal keeps them.

Host endpoints live under `/api/dsh-v-cosmos/` (loopback, same port as the UI):

| Endpoint | Purpose |
|---|---|
| `GET /scene` | Galaxy skeleton (constellations / star lifecycles / nebulae / edges) |
| `GET /events` | SSE light-frame broadcast (proposal / association changes) |
| `GET/PUT /config` | Action-button shared config (CAS writes) |
| `POST /archive-sessions` | Batch archive sessions (skip running work, per-session outcomes) |
| `POST /rename-session` | Prefix rename (session sweep) |
| `POST /bind-session` | Explicit session↔proposal binding (replace semantics, idempotent) |
| `POST /render-skill-text` | Skill-text path-token render service (for external loaders; no persistence) |
| `POST /dismiss-embryo` | Dismiss a pending anchor (guarded, user-click only) |
| `GET /proposal-model?wsId=&proposalId=` | Fresh read of the selected proposal's optional `.state.json` `model` at click time (read-only, tolerant; `model:null` when absent/invalid) |

### Render service endpoint (skill-text path tokens)

External skill-loading mechanisms (for example a plugin that reads skill files directly
from a mapped directory and injects them into a session) can submit the **whole** text to
be injected before injection, and get it back after the path tokens are rendered per
[cosmos-spec/CONTRACT.md](cosmos-spec/CONTRACT.md) §9 — same single source as the skill
provider (same pure function, same config read surface), so no second implementation exists:

`POST /api/dsh-v-cosmos/render-skill-text` (UTF-8 JSON):

```json
// request
{ "text": "<whole skill text to inject>" }
// response 200
{ "content": "<rendered text>", "rendered": true, "configured": true,
  "containsToken": true, "warning": null }
```

- `content`: the whole rendered text (inject it as-is);
- `rendered`: whether a token replacement happened this time. The unresolved fallback shape
  prepends a warning line, so `content` differs from the source while `rendered` is `false` —
  **do not use `rendered` to decide whether `content` changed**;
- `configured`: whether a resolved value is available; `containsToken`: whether the text
  contains a token occurrence (whole-word; a bare token-name mention does not count);
  `warning`: the warning line only when the text contains an occurrence **and** no resolved
  value is available (same source as the provider fallback, distinguishing "unset" from
  "read error"), otherwise `null`;
- missing `text` or wrong type → `400 { "error": "invalid" }`; config is read live per request.

Caller degradation matrix (an absent / unreachable endpoint **is** the negotiation
mechanism; no version probing needed):

| Case | Caller behaviour |
|---|---|
| `200` | Inject `content` (rendered; or the "warning line + original" fallback shape when unset) |
| `404` (older plugin) / connection failure / timeout | Inject the original text plus one degradation note (e.g. "render service unreachable, paths kept as-is"); MUST NOT block injection |

Zero intrusion: the endpoint has no config and no persistence, writes no files and never
touches `openspec/` artifacts — rendering only affects the response text (same exposure as
the provider injection surface; the response never contains config values).

## Development

```bash
npm run build   # esbuild browser half + host half direct-out (lib/)
npm run check   # node --check over all artifacts
npm test        # 57 node smoke suites
```

```
src/index.mjs     host half: routes / SSE / fs.watch / association engine / config channel
src/client.jsx    browser half: full page / panel / action bar / settings wiring
src/cosmos/       render engine, style-D skin and skin registry
src/*.mjs         pure logic: scan / merge / panel / actions / associations / sweep / shortcuts / config store
test/             node smoke suites (57)
```

`lib/` (build output), `demo/`, `openspec/`, `docs/`, `.trae/`, `.dsh-v-explorer/` are not
committed; committed = `src/`, `test/`, `build.mjs`, `package.json`, `cordis.patch.yml`,
`cosmos-spec/`, both READMEs and the LICENSE.

## License

MIT

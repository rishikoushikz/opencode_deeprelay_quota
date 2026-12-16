# opencode-deeprelay-quota

[![npm](https://img.shields.io/npm/v/opencode-deeprelay-quota.svg)](https://www.npmjs.com/package/opencode-deeprelay-quota)
[![CI](https://github.com/rishikoushikz/opencode_deeprelay_quota/actions/workflows/ci.yml/badge.svg)](https://github.com/rishikoushikz/opencode_deeprelay_quota/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/opencode-deeprelay-quota.svg)](./LICENSE)

Your **actual** [DeepRelay](https://deeprelay.ai) subscription quota, inside [OpenCode](https://opencode.ai).

Two surfaces, one plugin:

| Where | What you get |
|---|---|
| **Terminal (TUI)** | A footer line with remaining-quota percentages, and a `/quota` panel |
| **Desktop app** | A usage ring in the header, and a Quota tab in the right-hand inspector |

Both cover the same data: monthly and weekly meters, weighted usage, wallet, web searches, and reset dates, refreshed
every 60 seconds.

```
DT in 75% out 98% wk 77% 98% cap 99%
```

```text
┌─ Quota & Usage ─────────────────────────────────────────────────┐
│                                                                 │
│  Plus $4.99/month ● active                                      │
│  Renews Jan 04, 2027, 03:45 PM · in 19d 1h                       │
│                                                                 │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  Monthly                                           left / limit  │
│  in  ━━━━━━━━────    1.7B / 2.5B 70%                            │
│  out ━━━━━━━━━━━─  245.2M / 250M 98%                            │
│                                                                 │
│  Weekly                                                         │
│  in  ━━━━━━──────  353.1M / 625M 56%                            │
│  out ━━━━━━━━━━━─    61M / 62.5M 97%                            │
│    Resets Dec 18, 2026, 11:25 AM · in 1d 21h                    │
│                                                                 │
│  Usage backstop                                    left / limit  │
│  cap ━━━━━━━━━━━─ $494.57 / $500 98%                            │
│                                                                 │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  Search                                                0 / 500  │
│  Wallet                                    $0.00 · plan only   │
│                                                                 │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  Top models                                   weighted share    │
│  deepseek-v4.1-flash                                   1×  89.4% │
│  glm-5.4                                              12×   7.0% │
│  glm-5.3-flash                                      1.75×   3.5% │
│                                                                 │
│  Cache saved $43.71 vs uncached                                 │
│                                                                 │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  updated 14s ago                   /quota refresh · esc to close │
└─────────────────────────────────────────────────────────────────┘
```

The dialog is a panel, not a floating block: the theme's raised surface, a hairline border, padding on every
side, and thin `━`/`─` bars. The dialog width comes from the terminal (capped at 100 columns) and the bars fill
whatever the label, amount and percentage columns leave, so the row is used end to end at 80 columns or 200.

Bar and percentage follow the theme's own state colors: green while comfortable, amber below the
`warnPercent` threshold (50 by default), red below `criticalPercent` (20). The used part of the bar is drawn in
`text.faint`, a token that is guaranteed to read against a surface.

## Why weighted tokens matter

DeepRelay's plan is metered in **weighted** tokens: every model carries a usage factor, and a token on a ×12 model
spends twelve of the allowance. A raw token count would badly understate what you have burned.

This plugin reads `usage.weighted_input_tokens` and friends — the same figures the server gates on — so what it shows
is what will actually stop your requests. In the example above `glm-5.4` served 4.3M tokens but cost 52M of quota; the
footer reflects the 52M.

## Install

```sh
opencode plugin add opencode-deeprelay-quota
```

That is the whole install. It works with **OpenCode 2.1 or newer** on the terminal and the desktop app, with nothing
to build, no Bun, no Python, and no runtime dependency beyond the SDK OpenCode already provides.

The published package carries the prebuilt desktop bundle (`dist/gui-experimental.cjs`), so the desktop part works
without a build step.

Prefer not to use the plugin manager? See [Manual install](#manual-install).

### 1. Set the API key

The plugin reads **only** `DEEPRELAY_API_KEY` — not a config field, not an option, not another variable. That is
deliberate: a key that cannot live in `opencode.json` cannot be committed by accident.

```sh
export DEEPRELAY_API_KEY=deeprelay_live_...
```

This must be in the environment **OpenCode itself starts from**:

| How you launch OpenCode | Where to put it |
|---|---|
| Terminal | `~/.bashrc`, `~/.zshrc`, or your shell profile |
| Desktop (Linux) | `~/.config/environment.d/deeprelay.conf` containing `DEEPRELAY_API_KEY=...`, then log out and back in |
| Desktop (macOS) | `launchctl setenv DEEPRELAY_API_KEY deeprelay_live_...` |

A key exported in a terminal will **not** reach OpenCode Desktop — the app is launched by the desktop session, not by
your shell. After setting it, verify it is visible:

```sh
# terminal launch
echo $DEEPRELAY_API_KEY

# desktop launch (Linux): the app inherits the systemd user environment
systemctl --user show-environment | grep DEEPRELAY_API_KEY
```

### 2. Confirm the plugin is registered

`opencode plugin add` writes the entry to your global config. Check it:

```jsonc title="~/.config/opencode/opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-deeprelay-quota"]
}
```

The desktop app reads plugins from `opencode.json(c)`, so this one entry is what makes the Quota tab appear in every
window. One entry loads all three parts: server, terminal and desktop.

Pin a version with `opencode plugin add opencode-deeprelay-quota@1.2.0`, or let it follow releases with
`opencode-deeprelay-quota@^1.0.0`.

#### Manual install

Without the plugin manager, copy the files OpenCode needs:

```sh
git clone https://github.com/rishikoushikz/opencode_deeprelay_quota
mkdir -p ~/.config/opencode/plugins/deeprelay-quota
cp -r opencode_deeprelay_quota/src opencode_deeprelay_quota/dist \
      opencode_deeprelay_quota/package.json opencode_deeprelay_quota/LICENSE \
      ~/.config/opencode/plugins/deeprelay-quota/
```

Then point the config at the folder:

```jsonc
{
  "plugins": ["./plugins/deeprelay-quota"]
}
```

Those 17 files are the whole plugin; tests and CI config are left behind because OpenCode does not read them. OpenCode
resolves `@opencode/plugin` at runtime, so do not copy `node_modules` in — it is unused and only slows discovery.

### 3. Restart OpenCode

Quit and reopen — both the terminal and the desktop app cache plugin code at startup.

| Where | What you should see |
|---|---|
| Terminal | A footer line above the prompt: `DT in 72% 98% · wk 64% 97%` |
| Desktop | A ring and percentage in the header beside the context ring, and a **Quota** tab next to **Context** |

### 4. Confirm it loaded

```sh
opencode api GET /api/plugin | grep -A9 deeprelay-quota
```

A working install prints `"server": true, "tui": true, "rpc": true, "gui": true` and `"status": "active"`. If the
status is anything else, **Settings > Extensions > Plugins** names the reason.

### Uninstall

```sh
rm -rf ~/.config/opencode/plugins/deeprelay-quota
```

Then remove its line from `opencode.jsonc` and restart.

### Updating

```sh
opencode plugin update opencode-deeprelay-quota
```

Then restart OpenCode. A release carries its own `dist/gui-experimental.cjs`, so there is nothing to build.

To check first:

```sh
opencode plugin check
```

A manual install is a copy with no `.git`, so `git pull` does not work inside it. Re-copy from a fresh clone instead,
or clone straight into the plugin directory if you would rather pull:

```sh
git clone https://github.com/rishikoushikz/opencode_deeprelay_quota \
  ~/.config/opencode/plugins/deeprelay-quota
git -C ~/.config/opencode/plugins/deeprelay-quota pull    # later
```

Only rebuild (`npm ci && npm run build:gui`) if you edited anything under `src/gui/` yourself.

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Footer shows `DT key missing` | `DEEPRELAY_API_KEY` is not in OpenCode's environment. See step 1 — the desktop app needs the systemd/launchd route, not a shell export. |
| Footer shows `DT auth failed` | Key is invalid or revoked. Mint a new one, or run `deeprelay login`. |
| Desktop shows no ring and no Quota tab | Plugin not listed in `opencode.jsonc`, or the app was not restarted. Check step 4. |
| Desktop shows no tab but terminal works | The desktop app loads GUI code from `dist/gui-experimental.cjs`. Confirm that file exists in your install: without it the server and terminal parts still load, and only the desktop part is skipped. `git status` in the plugin directory should not show `dist/` as deleted. |
| Tab opens but stays empty | The server part could not reach DeepRelay. `/quota refresh` retries; the panel keeps the last good snapshot and marks it cached. |
| `403` in `/quota` | The key lacks the `billing:read` scope. Use a `standard` or `full_access` key. |
| Everything looks 2px tight / styling stale | Desktop cached an old bundle. Quit the app fully — closing the window is not enough on macOS. |

## Desktop app

OpenCode Desktop has no terminal footer, so the plugin uses the app's own inspector instead of inventing a floating
widget. Quota lives where the app already keeps its session readings:

**A trigger in the timeline header**, beside the context ring. A small ring shows the share still available, with the
percentage next to it. Clicking it opens or focuses the Quota tab. The ring, not an icon, because the reading *is* a
share.

**A Quota tab in the right-hand inspector**, next to Context. Same typography, spacing and two-column grid as Context,
because it inherits the host's chrome and reads the app's own color tokens rather than defining a palette:

```text
Plan  ● active              Renews
Plus · $4.99/month          Jan 04, 2027, 03:45 PM
                            in 19d 3h
────────────────────────────────────────────────────
Monthly
Input                       Output
72% 1.8B / 2.5B             98% 245.3M / 250M
████████████░░░░░░░░        ██████████████████░

Weekly
Input                       Output
64% 403.1M / 625M           97% 61.1M / 62.5M
███████████░░░░░░░░░        █████████████████░░
Resets Dec 18, 2026, 11:25 AM · in 1d 22h

────────────────────────────────────────────────────
Backstop cap                Search
98% $494.80 / $500          0 / 500

Wallet                      Cache saved
$0.00 · Plan only           $40.80

────────────────────────────────────────────────────
Top models                            ↻ Refresh
deepseek-v4.1-flash   1×    88.7%
glm-5.4               12×    7.6%
glm-5.3-flash         1.75×  3.8%

────────────────────────────────────────────────────
Updated 8s ago
```

There is no floating pill above the composer and no toast. A number you have to dismiss is worse than one you can leave
open beside the conversation.

`/quota` opens or focuses the tab; `/quota refresh` refreshes before opening. The tab is also in the side panel's **+**
menu, and the command palette lists **Show DeepRelay quota**.

### Why desktop needs the server part

A desktop window is a web page. It cannot read `DEEPRELAY_API_KEY` from the environment, and the page's origin is
subject to CORS, so it cannot call `api.deeprelay.ai` directly. The plugin therefore splits the work:

```text
desktop window  ──RPC──▶  server part  ──HTTPS──▶  api.deeprelay.ai
 (header ring,             (holds the key,
  Quota tab)                one shared cache)
```

The server part registers one RPC method and owns a single cache, so every window and tab reads the same snapshot and
DeepRelay sees one request per minute, not one per window. The terminal path stays in-process; a local terminal
attached to a remote server must not need that server's credentials.

`gui-experimental` is the export name the desktop app requires, and its API is marked experimental by OpenCode. If a
future release renames it, the terminal part keeps working untouched.

### Matching the native panel

The panel is monochrome, like the Context tab. Every color is one of the app's own tokens with a neutral fallback, so
the panel follows light and dark themes without a separate stylesheet:

| Use | Token |
|---|---|
| values and figures | `--v2-text-text-base` |
| labels | `--v2-text-text-weak` |
| secondary text | `--v2-text-text-muted` |
| hairlines, bar tracks | `--v2-border-border-muted` |
| chip and row hover | `--v2-overlay-simple-overlay-hover` |
| multipliers | `--v2-font-family-mono` |

Type follows the app's own scale: 11px labels and 13px values, with `font-variant-numeric: tabular-nums` throughout so
a column of percentages lines up.

**Color is reserved for one case.** A meter under 15% remaining turns its figure and bar to `--v2-state-fg-warning`, and
under the critical threshold to `--v2-state-fg-danger`. A healthy meter stays neutral: an alarm on a full tank is
noise. The only always-on color is the 6px dot in the `active` chip.

Bars are 4px, rounded, drawn on the hairline token with a neutral fill. They encode the share left, so 99% does not
render as a full bar.

Groups are separated by 1px hairlines with 12px of internal rhythm, matching the Context tab's density rather than
spacing sections out.

### Building the desktop bundle

The desktop app loads a prebuilt CommonJS file, `dist/gui-experimental.cjs`. That file is committed, so neither
installing nor updating requires a build. Only rebuild after editing anything under `src/gui/`:

```sh
npm ci
npm run build:gui     # writes dist/gui-experimental.cjs
```

The build fails on an import the app does not provide, which is a useful guard: only `solid-js`, `effect`,
`@opencode/client`, `@opencode/plugin/{gui,rpc}`, `@opencode/schema/rpc` and Node/Electron built-ins are available to
the window.

## Commands

| Command | What it does |
|---|---|
| `/quota` | Full report: plan, every meter, searches, wallet, resets, top models |
| `/quota refresh` | Force a fetch now, then show the report |
| `/quota json` | The normalized snapshot as JSON (for bug reports) |

All three work in the terminal; the first two also work in the desktop composer.

`DeepRelay quota` and `Refresh DeepRelay quota` are also in the command palette (`ctrl+p`).

## Options

All optional. Defaults are in brackets.

| Option | Type | Meaning |
|---|---|---|
| `refreshIntervalMs` | number | Auto-refresh period [`60000`]. Minimum `15000` |
| `timeoutMs` | number | Per-request timeout [`8000`]. Maximum `60000` |
| `footerStyle` | `"full"` \| `"compact"` | `full`: `DT in 75% out 98% wk 77% 98% · cap 99%`. `compact`: `DT 75%/98% · 77%/98%` [`full`] |
| `showWalletInFooter` | boolean | Append the wallet balance [`false`] |
| `warnPercent` | number | At or above this percent left is green [`50`] |
| `criticalPercent` | number | Below this percent left is red [`20`] |
| `baseUrl` | string | API base URL [`https://api.deeprelay.ai/v1`] |
| `debug` | boolean | Log one line per refresh, never the key [`false`] |
| `cacheTtlMs` | number | How long a snapshot stays fresh [`55000`] |

```jsonc
{
  "plugins": [
    {
      "package": "opencode-deeprelay-quota",
      "options": { "footerStyle": "compact", "warnPercent": 40, "criticalPercent": 15 }
    }
  ]
}
```

## Colors

Each meter is colored on its own:

| Level | Means | Theme token |
|---|---|---|
| green | at or above `warnPercent` left | `text.feedback.success` |
| yellow | at or above `criticalPercent` left | `text.feedback.warning` |
| red | below `criticalPercent`, or any request error | `text.feedback.error` |
| dim | no plan, meter unavailable, or a label | `text.faint` / `text.muted` |

## Behavior when things go wrong

The plugin never throws into OpenCode. Every problem becomes visible state:

| Situation | Footer | `/quota` |
|---|---|---|
| `DEEPRELAY_API_KEY` unset | `DT key missing` | How to set it; no request is made |
| 401 | `DT auth failed` | Mint a new key, or `deeprelay login` |
| 403 | `DT no billing:read` | Use a `standard`/`full_access` key |
| 404 | `DT no subscription` | The org has no subscription record |
| 429 | `DT rate limited` | Honors `Retry-After` |
| 5xx | `DT server error` | Retries with backoff |
| Timeout | `DT timeout` | Last good snapshot stays on screen |
| Offline | `DT offline` | Last good snapshot stays on screen |
| Unparseable body | `DT bad response` | `/quota json` shows what parsed |

A failed refresh keeps the last good figures and marks them `· stale` rather than blanking the footer. Failures back
off from 60s to 5 minutes; the 60s timer resumes after the next success. `Retry-After` and `request_id` values are read
from both RFC 9457 problem documents and OpenAI-style error envelopes.

Unsubscribed accounts show `DT no plan` — not `0%` — because the API still reports the Base plan's allowances, and a
subscriber whose usage meter cannot be read shows `DT meter ?` instead of a full bar it cannot confirm.

## Privacy

Two network calls to your own configured DeepRelay host: the first fetch, then one per 60s. Nothing else leaves the
process. The only data read is `GET /v1/billing/subscription`. The API key is sent solely as the `Authorization`
header to that URL; it is never logged, cached to disk, included in an error message, or written by `debug`.

Snapshots live in TUI memory and are discarded when OpenCode exits.

## How it is built

```text
src/core/         pure TypeScript, no OpenCode imports, fully unit-tested
  config.ts       options + DEEPRELAY_API_KEY
  types.ts        wire types, snapshot, failures
  parse.ts        tolerant normalization (snake_case and camelCase)
  compute.ts      weighted remaining, percents, levels, backstop
  format.ts       footer segments, detail report, error text
  client.ts       fetch, error classification, TTL cache, single-flight, backoff
src/index.ts      server part: loads the TUI part from one config entry
src/tui.tsx       footer slots, /quota keymap command, 60s timer
```

Verified plugin APIs, not guessed ones:

- `context.ui.slot({ append: "home.footer.status" | "prompt.footer.status", render })` — official footer slots
- `context.keymap.layer(() => ({ slash: { name: "quota" }, run }))` — official slash completion
- `context.storage.memory(key, { initial })` — reactive store, read inside `createMemo` so the footer updates
- `context.ui.dialog.alert` / `context.ui.toast` — detail view and errors
- `context.theme.text.feedback.{success,warning,error}.base` — theme-aware colors

## Publishing (maintainers)

The package is published as [`opencode-deeprelay-quota`](https://www.npmjs.com/package/opencode-deeprelay-quota). To
release:

```sh
npm version patch    # or minor / major; published versions cannot be reused
npm run check        # typecheck both projects and run the tests
npm run build:gui    # refresh dist/gui-experimental.cjs, which npm carries
npm publish --access public
git push --follow-tags
```

`package.json` lists `dist` in `files`, so the prebuilt desktop bundle ships with the package and users never need a
build step. `prepublishOnly` re-runs the build and the checks.

Releasing without rebuilding `dist` publishes a desktop bundle that does not match `src/`. If a release changes
anything under `src/gui/`, run `npm run build:gui` and commit the result before tagging.

## Development

```sh
npm install
npm run typecheck   # two projects: TUI (OpenTUI JSX) and GUI (DOM JSX)
npm test            # node --test, no test dependency
npm run check       # both
```

Tests run against a captured real API response (`test/fixtures/plus-active.json`) and cover the weighted-vs-raw
invariant, threshold boundaries, unsubscribed and meter-unavailable states, malformed bodies, every error class, TTL
caching, single-flight dedupe, and backoff.

## License

MIT

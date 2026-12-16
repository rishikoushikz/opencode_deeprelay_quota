# opencode-deeprelay-quota

Your **actual** [DeepRelay](https://deeprelay.ai) subscription quota, inside [OpenCode](https://opencode.ai).

Two surfaces, one plugin:

| Where | What you get |
|---|---|
| **Terminal (TUI)** | A footer line with remaining-quota percentages, and `/quota` with the full breakdown |
| **Desktop app** | A colored quota pill above the composer, and a `/quota` slash command |

Both cover the same data: monthly and weekly meters, weighted usage, wallet, web searches, and reset dates, refreshed
every 60 seconds.

```
DT in 75% out 98% wk 77% 98% cap 99%
```

```text
DeepRelay quota
Plus · active
Plan renews Jan 04, 2027, 03:45 PM (in 19d 4h)

Monthly (weighted tokens)
  input  1.8B left of 2.5B  75.6%
  output 245.5M left of 250M  98.2%

Weekly (weighted tokens)
  input  485.3M left of 625M  77.6%
  output 61.3M left of 62.5M  98.1%
  resets Dec 18, 2026, 11:25 AM (in 2d 0h)

Usage backstop
  cap     $495.24 left of $500.00  99.0%

Web searches 0/500 used this month
Wallet $0.00 · plan only, no credit fallback
Top models by weighted usage: deepseek-v4.1-flash 87.1% ×1 · glm-5.4 8.6% ×12 · glm-5.3-flash 4.3% ×1.75
Cache 97% of input · saved $36.05 vs uncached (list $4.75)

Auto-refresh every 60s · updated 11s ago
Run /quota refresh to fetch now.
```

## Why weighted tokens matter

DeepRelay's plan is metered in **weighted** tokens: every model carries a usage factor, and a token on a ×12 model
spends twelve of the allowance. A raw token count would badly understate what you have burned.

This plugin reads `usage.weighted_input_tokens` and friends — the same figures the server gates on — so what it shows
is what will actually stop your requests. In the example above `glm-5.4` served 4.3M tokens but cost 52M of quota; the
footer reflects the 52M.

## Install

Requires **OpenCode 2.1+** and **Node 22.18+** (both already needed by OpenCode itself). No Bun, no build step, no
Python, and no runtime dependency beyond the official `@opencode/plugin` SDK.

### 1. Set the API key

The plugin reads **only** `DEEPRELAY_API_KEY`. It is never read from `opencode.json`, a plugin option, or any other
variable, so it cannot be committed by accident.

```sh
export DEEPRELAY_API_KEY=deeprelay_live_...
```

Put that line in the environment **OpenCode starts from** — your shell profile for a terminal launch, or
`~/.config/environment.d/deeprelay.conf` (`DEEPRELAY_API_KEY=...`) and a fresh login session for a desktop launch. A
key exported in a terminal will not reach OpenCode Desktop.

### 2. Add the plugin

From a published package:

```sh
opencode plugin add opencode-deeprelay-quota
```

From a clone, copy the directory into a discovered plugin folder — OpenCode loads it automatically, and resolves
`@opencode/plugin` itself, so there is nothing to install:

```sh
git clone https://github.com/OWNER/opencode_deeprelay_quota
cp -r opencode_deeprelay_quota ~/.config/opencode/plugins/opencode-deeprelay-quota
```

That copy needs only `package.json` and `src/`. Keep `node_modules` out of a plugin directory: it is not used.

Or point at the clone from `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode_deeprelay_quota",
      "options": { "footerStyle": "full" }
    }
  ]
}
```

One entry is enough: the package ships a server part and a TUI part, and OpenCode loads the TUI part of a plugin its
server loads. Do not also add it to `cli.json`.

### 3. Restart OpenCode

The footer appears on the home screen and above the prompt. Type `/quota` for the breakdown.

## Desktop app

OpenCode Desktop has no terminal footer, so the plugin uses the app's own inspector instead of inventing a floating
widget. Quota lives where the app already keeps its session readings:

**A trigger in the timeline header**, beside the context ring. A small ring shows the share still available, with the
percentage next to it. Clicking it opens or focuses the Quota tab. The ring, not an icon, because the reading *is* a
share.

**A Quota tab in the right-hand inspector**, next to Context. Same typography, spacing and two-column grid as Context,
because it inherits the host's chrome and reads the app's own color tokens rather than defining a palette:

```text
Plan                      Renews
Plus · $4.99/month  active  Jan 04, 2027   · in 19d 3h

Monthly
Input                     Output
73% left                  98% left
1.8B / 2.5B               245.4M / 250M
▁▁▁▁▁▁▁▁▁▁░░░░            ▁▁▁▁▁▁▁▁▁▁▁▁▁░

Weekly
Input                     Output
67% left                  97% left
415.9M / 625M             60.8M / 62.5M
▁▁▁▁▁▁▁▁▁░░░░░            ▁▁▁▁▁▁▁▁▁▁▁▁▁░
Resets Dec 18, 2026, 11:25 AM · in 1d 23h

Backstop cap              Search
$494.98 / $500            0 / 500

Wallet                    Cache saved
$0.00 · Plan only         $38.17

Top models                                Refresh
deepseek-v4.1-flash    1x              87.9%
glm-5.4                12x              8.1%
glm-5.3-flash          1.75x            4.1%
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

The desktop app loads one prebuilt CommonJS file, so a source checkout needs `npm run build:gui` once:

```sh
npm install
npm run build:gui     # writes dist/gui-experimental.cjs
```

A published package ships that file already; `prepublishOnly` builds it.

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

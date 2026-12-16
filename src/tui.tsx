import { Plugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createMemo, For, Show } from "solid-js"
import { SubscriptionCache } from "./core/client.ts"
import { resolveConfig } from "./core/config.ts"
import {
    failureText,
    footerFailureSegments,
    footerSegments,
    reportText,
    staleMarker,
    type FooterSegment,
} from "./core/format.ts"
import type { QuotaFailure, QuotaSnapshot } from "./core/types.ts"

/** Persisted across hot reloads, not across restarts: this is live data. */
interface ViewState {
    snapshot: QuotaSnapshot | null
    failure: QuotaFailure | null
    stale: boolean
    loading: boolean
}

const THEME_KEY = "deeprelay-quota"

/**
 * Maps a segment level to a semantic theme token. Every token here is part of
 * the documented `ResolvedTheme` (`text.feedback.{success,warning,error}.base`
 * and `text.muted` / `text.faint`).
 */
function segmentColor(context: { readonly theme: ResolvedTheme }, level: FooterSegment["level"]) {
    const { theme } = context
    switch (level) {
        case "ok":
            return theme.text.feedback.success.base
        case "warn":
            return theme.text.feedback.warning.base
        case "critical":
            return theme.text.feedback.error.base
        case "none":
        case "unavailable":
            return theme.text.faint
        default:
            return theme.text.muted
    }
}

/**
 * DeepRelay subscription quota in the OpenCode TUI.
 *
 * Uses only documented plugin APIs:
 * - `context.ui.slot` with `home.footer.status` / `prompt.footer.status`
 * - `context.keymap.layer` with `slash` commands for `/quota`
 * - `context.storage.memory` for reactive, reload-safe state
 * - `context.ui.dialog` / `context.ui.toast` for the detail view
 */
export default Plugin.define({
    id: "deeprelay-quota.tui",
    setup(context) {
        const config = resolveConfig({ options: context.options })
        const cache = new SubscriptionCache({
            apiKey: config.apiKey ?? "",
            baseUrl: config.baseUrl,
            timeoutMs: config.timeoutMs,
            cacheTtlMs: config.cacheTtlMs,
            backoffBaseMs: config.refreshIntervalMs,
        })

        const [state, update] = context.storage.memory<ViewState>(THEME_KEY, {
            initial: {
                snapshot: null,
                failure: config.apiKey === null ? missingKey() : null,
                stale: false,
                loading: false,
            },
        })

        let disposed = false
        let inFlight: Promise<void> | null = null

        const refresh = (force: boolean): Promise<void> => {
            if (inFlight !== null) return inFlight
            update((draft) => {
                draft.loading = true
            })

            const task = (async () => {
                try {
                    const result = await cache.load(force)
                    if (disposed) return
                    update((draft) => {
                        draft.snapshot = result.snapshot
                        draft.failure = result.failure
                        draft.stale = result.stale
                        draft.loading = false
                    })
                    if (config.debug) {
                        const level = result.snapshot?.overall ?? result.failure?.kind ?? "none"
                        console.log(`[deeprelay-quota] refresh force=${force} result=${level} stale=${result.stale}`)
                    }
                } catch (error) {
                    // Defensive: a bug here must never break the TUI.
                    if (disposed) return
                    update((draft) => {
                        draft.failure = {
                            kind: "unknown",
                            message: error instanceof Error ? error.message : "Unexpected failure reading quota.",
                        }
                        draft.loading = false
                    })
                } finally {
                    inFlight = null
                }
            })()

            inFlight = task
            return task
        }

        // A memo, not a plain closure: `state` is a Solid store, so reading it
        // inside `createMemo` is what subscribes the footer to refreshes.
        const segments = createMemo<readonly FooterSegment[]>(() => {
            const snapshot = state.snapshot
            if (snapshot !== null) {
                return footerSegments(snapshot, {
                    style: config.footerStyle,
                    showWallet: config.showWalletInFooter,
                })
            }
            if (state.failure !== null) return footerFailureSegments(state.failure)
            return [{ text: "DT …", level: "unknown" }]
        })

        const suffix = createMemo(() => (state.stale && state.snapshot !== null ? staleMarker() : ""))

        const Footer = () => {
            return (
                <box flexDirection="row" gap={1}>
                    <For each={segments()}>
                        {(segment) => <text fg={segmentColor(context, segment.level)}>{segment.text}</text>}
                    </For>
                    <Show when={suffix() !== ""}>
                        <text fg={context.theme.text.faint}>{suffix()}</text>
                    </Show>
                </box>
            )
        }

        const showReport = async (argument: string | undefined) => {
            const mode = (argument ?? "").trim().toLowerCase()

            try {
                if (mode === "refresh" || mode === "r") {
                    await refresh(true)
                } else if (mode === "json") {
                    const snapshot = state.snapshot
                    await context.ui.dialog.alert({
                        title: "DeepRelay quota (normalized JSON)",
                        message:
                            snapshot === null
                                ? "Nothing has been fetched yet. Run /quota refresh first."
                                : JSON.stringify(snapshot, null, 2),
                    })
                    return
                }

                const snapshot = state.snapshot
                const failure = state.failure

                if (snapshot === null) {
                    await context.ui.dialog.alert({
                        title: "DeepRelay quota",
                        message: failure === null ? "No quota data yet." : failureText(failure),
                    })
                    return
                }

                const body = reportText(snapshot, {
                    now: Date.now(),
                    stale: state.stale,
                    refreshIntervalMs: config.refreshIntervalMs,
                })

                const message =
                    failure === null ? body : `${body}\n\nLast refresh failed:\n${failureText(failure)}`

                await context.ui.dialog.alert({ title: "DeepRelay quota", message })
            } catch (error) {
                context.ui.toast.show({
                    title: "DeepRelay quota",
                    message: error instanceof Error ? error.message : "Could not show quota.",
                    variant: "error",
                })
            }
        }

        if (config.apiKey === null) {
            // No key: never call the API, and make the fix discoverable.
            if (config.debug) console.log("[deeprelay-quota] DEEPRELAY_API_KEY is not set; quota fetch disabled")
        } else {
            void refresh(false)
        }

        const timer = setInterval(() => {
            if (config.apiKey === null) return
            void refresh(false)
        }, config.refreshIntervalMs)
        if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") timer.unref()

        const disposeHome = context.ui.slot({ append: "home.footer.status", render: () => <Footer /> })
        const disposePrompt = context.ui.slot({ append: "prompt.footer.status", render: () => <Footer /> })

        context.keymap.layer(() => ({
            mode: "global",
            priority: 10,
            commands: [
                {
                    id: "deeprelay-quota.show",
                    title: "DeepRelay quota",
                    description: "Show remaining DeepRelay subscription quota",
                    group: "DeepRelay",
                    palette: true,
                    slash: { name: "quota", aliases: ["deeprelay-quota"], arguments: true },
                    run: (input) => showReport(input),
                },
                {
                    id: "deeprelay-quota.refresh",
                    title: "Refresh DeepRelay quota",
                    group: "DeepRelay",
                    palette: true,
                    run: () => refresh(true),
                },
            ],
        }))

        return () => {
            disposed = true
            clearInterval(timer)
            disposeHome()
            disposePrompt()
        }
    },
})

function missingKey(): QuotaFailure {
    return { kind: "missing_key", message: "DEEPRELAY_API_KEY is not set." }
}

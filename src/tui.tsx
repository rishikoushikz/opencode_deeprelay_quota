import { Plugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createMemo, For, Show } from "solid-js"
import { SubscriptionCache } from "./core/client.ts"
import { resolveConfig } from "./core/config.ts"
import {
    alignLeft,
    alignRight,
    failureText,
    footerFailureSegments,
    footerSegments,
    overview,
    staleMarker,
    type FooterSegment,
    type MeterRow,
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

        // No `gap`: spacing is baked into the segments so columns stay exact.
        const Footer = () => {
            return (
                <box flexDirection="row">
                    <For each={segments()}>
                        {(segment) => <text fg={segmentColor(context, segment.level)}>{segment.text}</text>}
                    </For>
                    <Show when={suffix() !== ""}>
                        <text fg={context.theme.text.faint}>{suffix()}</text>
                    </Show>
                </box>
            )
        }

        const COL_LABEL = 6
        const COL_VALUE = 17
        const COL_PERCENT = 9

        const MeterLine = (props: { readonly row: MeterRow }) => (
            <box flexDirection="row">
                <text fg={context.theme.text.muted}>{alignLeft(props.row.label, COL_LABEL)}</text>
                <text fg={segmentColor(context, props.row.level)}>{props.row.filled}</text>
                <text fg={context.theme.text.faint}>{props.row.empty}</text>
                <text fg={context.theme.text.base}>{alignRight(props.row.value, COL_VALUE)}</text>
                <text fg={segmentColor(context, props.row.level)}>{alignRight(props.row.percent, COL_PERCENT)}</text>
            </box>
        )

        const Section = (props: { readonly title: string; readonly note?: string | undefined }) => (
            <text fg={context.theme.text.faint}>
                {props.note === undefined ? props.title : alignLeft(props.title, 34) + props.note}
            </text>
        )

        /** Structured detail view. Fixed columns, so no figure wraps mid-number. */
        const QuotaDialog = () => {
            const snapshot = state.snapshot
            if (snapshot === null) {
                return <text fg={context.theme.text.base}>No quota data yet.</text>
            }
            const view = overview(snapshot, Date.now(), state.stale)
            return (
                <box flexDirection="column" gap={1}>
                    <box flexDirection="column">
                        <text fg={context.theme.text.base}>{view.plan}</text>
                        <text fg={context.theme.text.muted}>{view.renews}</text>
                    </box>

                    <box flexDirection="column">
                        <Section title="MONTHLY" note="left / limit" />
                        <For each={view.monthly}>{(row) => <MeterLine row={row} />}</For>
                    </box>

                    <box flexDirection="column">
                        <Section title="WEEKLY" />
                        <For each={view.weekly}>{(row) => <MeterLine row={row} />}</For>
                        <Show when={view.weeklyReset !== null}>
                            <text fg={context.theme.text.muted}>{`  ${view.weeklyReset}`}</text>
                        </Show>
                    </box>

                    <Show when={view.cap !== null}>
                        <box flexDirection="column">
                            <Section title="USAGE BACKSTOP" note="left / limit" />
                            <MeterLine row={view.cap!} />
                        </box>
                    </Show>

                    <box flexDirection="column">
                        <Show when={view.searches !== null}>
                            <text fg={context.theme.text.base}>{`SEARCH  ${view.searches}`}</text>
                        </Show>
                        <Show when={view.wallet !== null}>
                            <text fg={context.theme.text.muted}>{`WALLET  ${view.wallet}`}</text>
                        </Show>
                    </box>

                    <Show when={view.models.length > 0}>
                        <box flexDirection="column">
                            <Section title="TOP MODELS" note="weighted share" />
                            <For each={view.models}>{(line) => <text fg={context.theme.text.muted}>{`  ${line}`}</text>}</For>
                        </box>
                    </Show>

                    <Show when={view.cache !== null}>
                        <text fg={context.theme.text.muted}>{`CACHE  saved ${view.cache} vs uncached`}</text>
                    </Show>

                    <For each={view.notices}>
                        {(notice) => <text fg={context.theme.text.feedback.warning.base}>{notice}</text>}
                    </For>

                    <text fg={context.theme.text.faint}>{`updated ${view.stamp} · /quota refresh · esc to close`}</text>
                </box>
            )
        }

        const openDialog = () => {
            if (state.snapshot === null) {
                void context.ui.dialog.alert({
                    title: "DeepRelay quota",
                    message: state.failure === null ? "No quota data yet." : failureText(state.failure),
                })
                return
            }
            context.ui.dialog.show(() => <QuotaDialog />)
            // `show` resets presentation, so this must come after it.
            context.ui.dialog.set({ size: "large", centered: true })
        }

        const showReport = async (argument: string | undefined) => {
            const mode = (argument ?? "").trim().toLowerCase()
            try {
                if (mode === "refresh" || mode === "r") {
                    await refresh(true)
                    openDialog()
                    return
                }
                if (mode === "json") {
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
                openDialog()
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

        // The prompt footer sits on its own line and stays readable. The bottom
        // row is shared with OpenCode's MCP/plugin/version indicators, so it is
        // opt-in rather than the default.
        const disposePrompt = context.ui.slot({ append: "prompt.footer.status", render: () => <Footer /> })
        const disposeHome = config.homeFooter
            ? context.ui.slot({ append: "home.footer.status", render: () => <Footer /> })
            : () => {}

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

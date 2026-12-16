import { Plugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createMemo, For, Show } from "solid-js"
import { SubscriptionCache } from "./core/client.ts"
import { resolveConfig } from "./core/config.ts"
import {
    failureText,
    footerFailureSegments,
    footerSegments,
    layoutFixedWidth,
    tuiColumns,
    tuiLayout,
    staleMarker,
    type FooterSegment,
    type MeterRow,
    type TuiMeterRow,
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

        // Model table widths: a multiplier badge and a share percentage.
        const MODEL_FACTOR = 6
        const MODEL_SHARE = 7

        // The dialog is a panel, not a floating block: a raised surface, a
        // hairline border, and padding so nothing touches the edge.
        const panel = () => context.theme.background.raised.base
        const hairline = () => context.theme.border.base
        // Not hue.neutral[700]: that resolved to the panel background itself, so
        // the used part of every bar was invisible.
        const track = () => context.theme.text.faint

        /**
         * Green while comfortable, yellow under the warn threshold, red under
         * the critical one. A bar you cannot read as a warning is a bar that
         * hides the only thing worth knowing.
         */
        const barColor = (level: MeterRow["level"]) => {
            if (level === "critical") return context.theme.text.feedback.error.base
            if (level === "warn") return context.theme.text.feedback.warning.base
            if (level === "ok") return context.theme.text.feedback.success.base
            return context.theme.text.muted
        }

        const Divider = () => <box height={1}><text fg={hairline()}>{"─".repeat(200)}</text></box>

        /**
         * A heading with its note right-aligned where the values end, so the
         * note labels the column it describes instead of floating at the modal
         * edge. The free space sits between them, which is what a table head
         * should look like.
         */
        const SectionHead = (props: {
            readonly title: string
            readonly note?: string
            readonly columns: ReturnType<typeof tuiColumns>
        }) => (
            <box flexDirection="row" gap={1}>
                <box flexGrow={1}>
                    <text fg={context.theme.text.muted}>{props.title}</text>
                </box>
                <Show when={props.note !== undefined}>
                    {/* Ends over the value column, not past the percent column. */}
                    <box flexDirection="row" justifyContent="flex-end">
                        <text fg={context.theme.text.faint}>{props.note}</text>
                    </box>
                </Show>
                <box width={props.columns.percent} />
            </box>
        )

        const QuotaDialog = () => {
            const snapshot = state.snapshot
            if (snapshot === null) {
                return (
                    <box
                        flexDirection="column"
                        backgroundColor={panel()}
                        border
                        borderColor={hairline()}
                        paddingX={2}
                        paddingY={1}
                    >
                        <text fg={context.theme.text.base}>No quota data yet.</text>
                        <text fg={context.theme.text.muted}>Run /quota refresh to fetch it.</text>
                    </box>
                )
            }

            // The bar fills the row, so its width comes from the terminal: the
            // dialog's content area, less the columns that hold fixed-width text
            // and the gaps between columns.
            // Two borders plus paddingX 2 on each side.
            const CHROME = 6
            const dialogWidth = createMemo(() =>
                Math.max(56, Math.min(100, (context.renderer.width || 100) - 6)),
            )
            const contentWidth = createMemo(() => dialogWidth() - CHROME)

            const barWidth = createMemo(() => {
                // A target content width: the terminal, capped so the dialog
                // stays readable, less the columns that hold text.
                const layout = tuiLayout(snapshot, Date.now(), state.stale)
                return Math.max(8, contentWidth() - layoutFixedWidth(layout))
            })
            const view = tuiLayout(snapshot, Date.now(), state.stale, { barWidth: barWidth() })
            const columns = createMemo(() => tuiColumns(view))

            // The spacer is what puts the figures on the right edge instead of
            // leaving the dialog half empty: label and bar stay left, the
            // spacer absorbs the slack, value and percent close the row.
            const Meter = (props: { readonly row: TuiMeterRow }) => (
                <box flexDirection="row" gap={1}>
                    <box width={columns().label}>
                        <text fg={context.theme.text.muted}>{props.row.label}</text>
                    </box>
                    <box width={columns().bar} flexDirection="row">
                        <text fg={barColor(props.row.level)}>{props.row.filled}</text>
                        <text fg={track()}>{props.row.empty}</text>
                    </box>
                    <box flexGrow={1} />
                    <box width={columns().value} flexDirection="row" justifyContent="flex-end">
                        <text fg={context.theme.text.base}>{props.row.value}</text>
                    </box>
                    <box width={columns().percent} flexDirection="row" justifyContent="flex-end">
                        <text fg={barColor(props.row.level)}>{props.row.percent}</text>
                    </box>
                </box>
            )

            return (
                <box
                    flexDirection="column"
                    backgroundColor={panel()}
                    border
                    borderColor={hairline()}
                    title={` ${view.title} `}
                    titleAlignment="left"
                    paddingX={2}
                    paddingY={1}
                    gap={1}
                    width={dialogWidth()}
                >
                    {/* Plan summary */}
                    <box flexDirection="column">
                        <box flexDirection="row" gap={1}>
                            <text fg={context.theme.text.base}>{view.plan}</text>
                            <Show when={view.price !== ""}>
                                <text fg={context.theme.text.muted}>{view.price}</text>
                            </Show>
                            <Show when={view.status !== null}>
                                <text fg={context.theme.text.feedback.success.base}>{`● ${view.status}`}</text>
                            </Show>
                        </box>
                        <text fg={context.theme.text.muted}>{view.renews}</text>
                    </box>

                    <Divider />

                    <box flexDirection="column">
                        <SectionHead title="Monthly" note="left / limit" columns={columns()} />
                        <For each={view.monthly}>{(row) => <Meter row={row} />}</For>
                    </box>

                    <box flexDirection="column">
                        <SectionHead title="Weekly" columns={columns()} />
                        <For each={view.weekly}>{(row) => <Meter row={row} />}</For>
                        <Show when={view.weeklyReset !== null}>
                            <text fg={context.theme.text.muted}>{`  ${view.weeklyReset}`}</text>
                        </Show>
                    </box>

                    <Show when={view.cap !== null}>
                        <box flexDirection="column">
                            <SectionHead title="Usage backstop" note="left / limit" columns={columns()} />
                            <Meter row={view.cap!} />
                        </box>
                    </Show>

                    <Divider />

                    <box flexDirection="column">
                        <Show when={view.searches !== null}>
                            <box flexDirection="row" justifyContent="space-between">
                                <text fg={context.theme.text.muted}>Search</text>
                                <text fg={context.theme.text.base}>{view.searches}</text>
                            </box>
                        </Show>
                        <Show when={view.wallet !== null}>
                            <box flexDirection="row" justifyContent="space-between">
                                <text fg={context.theme.text.muted}>Wallet</text>
                                <text fg={context.theme.text.base}>{view.wallet}</text>
                            </box>
                        </Show>
                    </box>

                    <Show when={view.models.length > 0}>
                        <Divider />
                        <box flexDirection="column">
                            <box flexDirection="row" gap={1}>
                                <box flexGrow={1}>
                                    <text fg={context.theme.text.muted}>Top models</text>
                                </box>
                                <text fg={context.theme.text.faint}>{"weighted share"}</text>
                            </box>
                            <For each={view.models}>
                                {(model) => (
                                    <box flexDirection="row" gap={1}>
                                        <box flexGrow={1}>
                                            <text fg={context.theme.text.base}>{model.name}</text>
                                        </box>
                                        <box width={MODEL_FACTOR} flexDirection="row" justifyContent="flex-end">
                                            <text fg={context.theme.text.faint}>{model.factor}</text>
                                        </box>
                                        <box width={MODEL_SHARE} flexDirection="row" justifyContent="flex-end">
                                            <text fg={context.theme.text.muted}>{model.share}</text>
                                        </box>
                                    </box>
                                )}
                            </For>
                        </box>
                    </Show>

                    <Show when={view.cache !== null}>
                        <box flexDirection="row" gap={1}>
                            <text fg={context.theme.text.muted}>Cache</text>
                            <text fg={context.theme.text.feedback.success.base}>{`saved ${view.cache}`}</text>
                            <text fg={context.theme.text.faint}>vs uncached</text>
                        </box>
                    </Show>

                    <For each={view.notices}>
                        {(notice) => <text fg={context.theme.text.feedback.warning.base}>{notice}</text>}
                    </For>

                    <Divider />

                    <box flexDirection="row" justifyContent="space-between">
                        <text fg={context.theme.text.faint}>{view.stamp}</text>
                        <text fg={context.theme.text.faint}>{view.hints}</text>
                    </box>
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

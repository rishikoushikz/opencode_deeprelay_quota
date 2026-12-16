import { Command, ComposerPill, Plugin, type ComposerPillView } from "@opencode/plugin/gui"
import { createMemo, createSignal } from "solid-js"
import { footerText, overview, staleMarker } from "./core/format.ts"
import { resolveConfig } from "./core/config.ts"
import type { QuotaFailure, QuotaSnapshot } from "./core/types.ts"
import { DeepRelayQuota } from "./rpc.ts"

/**
 * Desktop part.
 *
 * Renders quota as a composer pill: the desktop equivalent of the TUI footer,
 * and the officially supported place for a small status readout. The pill's
 * icon is toned success/warning/danger from the worst meter, so the same
 * green/yellow/red signal works here. Clicking it opens a popover with the
 * full breakdown that `/quota` shows in the terminal.
 *
 * All fetching happens in the server part over RPC: a window cannot read
 * `DEEPRELAY_API_KEY` from the environment, and the page's CORS policy blocks
 * a direct call to api.deeprelay.ai.
 */

interface State {
    readonly snapshot: QuotaSnapshot | null
    readonly failure: QuotaFailure | null
    readonly stale: boolean
}

const TONE = { ok: "success", warn: "warning", critical: "danger" } as const

export default Plugin.define({
    i18n: {
        en: {
            "pill.label": "DeepRelay quota",
            "command.open": "Show DeepRelay quota",
            "command.refresh": "Refresh DeepRelay quota",
            "panel.title": "DeepRelay quota",
        },
    },
    setup(ctx) {
        const config = resolveConfig({ options: ctx.options })
        const rpc = ctx.client.rpc(DeepRelayQuota)

        const [state, setState] = createSignal<State>({ snapshot: null, failure: null, stale: false })

        const load = async (force: boolean) => {
            try {
                const result = (await rpc.read({ force })) as {
                    snapshot?: QuotaSnapshot
                    failure?: QuotaFailure
                    stale: boolean
                }
                setState({
                    snapshot: result.snapshot ?? null,
                    failure: result.failure ?? null,
                    stale: result.stale,
                })
            } catch (error) {
                setState((previous) => ({
                    snapshot: previous.snapshot,
                    failure: {
                        kind: "network",
                        message: error instanceof Error ? error.message : "Could not read DeepRelay quota.",
                    },
                    stale: previous.snapshot !== null,
                }))
            }
        }

        void load(false)
        const timer = setInterval(() => void load(false), config.refreshIntervalMs)

        // Recomputed from the store, so the pill follows every refresh.
        const summary = createMemo(() => {
            const current = state()
            const snapshot = current.snapshot

            if (snapshot === null) {
                const kind = current.failure?.kind
                const label =
                    kind === "missing_key"
                        ? "DT no key"
                        : kind === "unauthorized"
                          ? "DT auth failed"
                          : kind === "forbidden"
                            ? "DT no billing:read"
                            : kind === "timeout" || kind === "network"
                              ? "DT offline"
                              : "DT quota ?"
                return { label, tone: "danger" as const, snapshot: null, stale: false }
            }

            const level = snapshot.overall
            const tone = level === "ok" ? TONE.ok : level === "warn" ? TONE.warn : level === "critical" ? TONE.critical : undefined

            return {
                label: footerText(snapshot, {
                    style: config.footerStyle,
                    showWallet: config.showWalletInFooter,
                }),
                tone,
                snapshot,
                stale: current.stale,
            }
        })

        ctx.add(ComposerPill, {
            id: "quota",
            order: 50,
            show: (): ComposerPillView | undefined => {
                const view = summary()
                // Hide entirely while the first read is in flight: an empty pill
                // is worse than none.
                if (view.snapshot === null && view.label === "DT quota ?" && state().failure === null) return undefined

                return {
                    label: view.label,
                    tone: view.tone,
                    title: ctx.t("pill.label"),
                    rows: [
                        { id: "refresh", label: ctx.t("command.refresh"), run: () => void load(true) },
                    ],
                }
            },
        })

        ctx.add(
            Command,
            (): Command => ({
            id: "show",
            title: ctx.t("command.open"),
            group: "DeepRelay",
            featured: true,
            slash: { name: "quota", arguments: true },
            run: (input) => {
                const force = (input ?? "").trim().toLowerCase() === "refresh"
                void load(force).then(() => {
                    const view = summary()
                    if (view.snapshot === null) {
                        ctx.toast.show({
                            title: ctx.t("panel.title"),
                            description: state().failure?.message ?? "No quota data yet.",
                            variant: "error",
                        })
                        return
                    }
                    const detail = overview(view.snapshot, Date.now(), state().stale)
                    ctx.toast.show({
                        title: detail.plan,
                        description: [
                            `monthly ${detail.monthly[0]?.percent} in / ${detail.monthly[1]?.percent} out`,
                            `weekly ${detail.weekly[0]?.percent} in / ${detail.weekly[1]?.percent} out`,
                            detail.cap === null ? "" : `cap ${detail.cap.percent}`,
                            `renews in ${detail.renews.replace(/^Renews /, "")}`,
                            state().stale ? staleMarker().replace(" · ", "") : "",
                        ]
                            .filter((line) => line !== "")
                            .join(" · "),
                        variant: "default",
                    })
                })
            },
            }),
        )

        return () => clearInterval(timer)
    },
})

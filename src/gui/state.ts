import { createSignal } from "solid-js"
import type { QuotaFailure, QuotaSnapshot } from "../core/types.ts"

/** The RPC surface the window calls; mirrored in `src/rpc.ts`. */
export interface QuotaRpc {
    read(input: { force?: boolean }): Promise<{
        snapshot?: QuotaSnapshot
        failure?: QuotaFailure
        stale: boolean
    }>
}

export interface QuotaView {
    readonly snapshot: QuotaSnapshot | null
    readonly failure: QuotaFailure | null
    readonly stale: boolean
    readonly loading: boolean
}

const [view, setView] = createSignal<QuotaView>({
    snapshot: null,
    failure: null,
    stale: false,
    loading: false,
})

/** Every contribution in one window reads this same snapshot. */
export function quotaView(): QuotaView {
    return view()
}

let requestRefresh: (force: boolean) => Promise<void> = async () => {}

/** The Refresh button and the `/quota refresh` argument both land here. */
export function refreshQuota(force = false): Promise<void> {
    return requestRefresh(force)
}

/** Starts the shared poller. Returns the cleanup the plugin registers. */
export function startQuota(rpc: QuotaRpc, intervalMs: number): () => void {
    let disposed = false

    const load = async (force: boolean) => {
        setView((current) => ({ ...current, loading: true }))
        try {
            const result = await rpc.read({ force })
            if (disposed) return
            setView({
                snapshot: result.snapshot ?? null,
                failure: result.failure ?? null,
                stale: result.stale,
                loading: false,
            })
        } catch (error) {
            if (disposed) return
            // Keep the last good snapshot, as the terminal does.
            setView((current) => ({
                snapshot: current.snapshot,
                failure: {
                    kind: "network",
                    message: error instanceof Error ? error.message : "Could not read DeepRelay quota.",
                },
                stale: current.snapshot !== null,
                loading: false,
            }))
        }
    }

    requestRefresh = (force) => load(force)
    void load(false)
    const timer = setInterval(() => void load(false), intervalMs)

    return () => {
        disposed = true
        requestRefresh = async () => {}
        clearInterval(timer)
    }
}

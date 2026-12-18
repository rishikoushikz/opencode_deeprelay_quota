"use strict"

/**
 * Shared quota state for one window.
 *
 * One poller feeds every contribution (header ring, inspector tab, command), so
 * the window makes one RPC request a minute, not one per contribution. The
 * snapshot lives in the host's in-memory store so it survives a hot reload of
 * the plugin code, and a signal tells the window to redraw when it changes.
 *
 * All fetching happens in the server part over RPC. A window cannot read
 * `DEEPRELAY_API_KEY`, and the page's CORS policy blocks api.deeprelay.ai.
 */

const RPC_ID = "deeprelay-quota"
const MIN_INTERVAL_MS = 15_000
const MAX_INTERVAL_MS = 3_600_000
const DEFAULT_INTERVAL_MS = 60_000
const STORE_KEY = "quota"

/**
 * @typedef {{
 *   snapshot: Record<string, any> | null,
 *   failure: { kind: string, message: string, status?: number, requestId?: string } | null,
 *   stale: boolean,
 *   loading: boolean,
 * }} QuotaState
 */

/** @returns {QuotaState} */
function emptyState() {
    return { snapshot: null, failure: null, stale: false, loading: false }
}

function readInterval(options) {
    const raw = options ? options.refreshIntervalMs : undefined
    const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN
    if (!Number.isFinite(parsed)) return DEFAULT_INTERVAL_MS
    return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(parsed)))
}

function errorMessage(error) {
    if (error && typeof error.message === "string" && error.message.length > 0) return error.message
    return "Could not read DeepRelay quota."
}

/**
 * Starts the window's poller.
 *
 * @param {any} ctx WindowContext
 * @returns {{ state: () => QuotaState, refresh: (force?: boolean) => Promise<void>, stop: () => void, version: () => number }}
 */
function startQuota(ctx) {
    const server = ctx.GetService("Server")
    const store = ctx.GetService("Store").Memory(STORE_KEY, emptyState())
    const signal = ctx.CreateSignal()
    const intervalMs = readInterval(ctx.options)

    let disposed = false
    let inFlight = null
    /** @type {number | null} */
    let timer = null

    /** @returns {QuotaState} */
    function read() {
        const value = store.Get()
        return value && typeof value === "object" ? value : emptyState()
    }

    function write(next) {
        store.Set(next)
        signal.Fire()
    }

    /**
     * @param {boolean} force
     */
    async function load(force) {
        if (disposed) return
        const current = read()
        write({ ...current, loading: true })
        try {
            const response = await server.RpcAsync(RPC_ID, "read", { force })
            if (disposed) return
            if (response && response.ok) {
                const envelope = response.json && typeof response.json === "object" ? response.json : {}
                // `POST /api/rpc/<id>/<method>` wraps the handler's result as
                // `{ output: <result> }`; tolerate a bare result too.
                const body =
                    envelope.output && typeof envelope.output === "object"
                        ? envelope.output
                        : envelope
                write({
                    snapshot: body.snapshot ?? null,
                    failure: body.failure ?? null,
                    stale: body.stale === true,
                    loading: false,
                })
            } else {
                // Keep the last good snapshot, as the terminal does.
                write({
                    snapshot: current.snapshot,
                    failure: {
                        kind: "network",
                        message:
                            (response && typeof response.error === "string" && response.error) ||
                            (response && response.status ? `DeepRelay server answered ${response.status}.` : "Could not reach the OpenCode server."),
                        ...(response && response.status ? { status: response.status } : {}),
                    },
                    stale: current.snapshot !== null,
                    loading: false,
                })
            }
        } catch (error) {
            if (disposed) return
            // Keep the last good snapshot, as the terminal does.
            write({
                snapshot: current.snapshot,
                failure: { kind: "network", message: errorMessage(error) },
                stale: current.snapshot !== null,
                loading: false,
            })
        }
    }

    /**
     * @param {boolean} [force]
     */
    function refresh(force = false) {
        if (disposed) return Promise.resolve()
        if (inFlight && force !== true) return inFlight
        const run = load(force === true).finally(() => {
            if (inFlight === run) inFlight = null
        })
        inFlight = run
        return run
    }

    function startTimer() {
        if (timer !== null) clearInterval(timer)
        timer = setInterval(() => {
            void refresh(false)
        }, intervalMs)
    }

    startTimer()
    void refresh(false)

    const connections = [
        // Retry as soon as the server connection comes back.
        server.Connected.Connect((connected) => {
            if (connected) void refresh(false)
        }),
        ctx.Disposing.Connect(() => {
            disposed = true
            if (timer !== null) clearInterval(timer)
            timer = null
            for (const connection of connections) connection.Disconnect()
        }),
    ]

    return {
        state: read,
        refresh,
        version: () => signal.Version(),
        stop() {
            disposed = true
            if (timer !== null) clearInterval(timer)
            timer = null
            for (const connection of connections) connection.Disconnect()
        },
    }
}

module.exports = {
    RPC_ID,
    MIN_INTERVAL_MS,
    MAX_INTERVAL_MS,
    DEFAULT_INTERVAL_MS,
    emptyState,
    readInterval,
    startQuota,
}

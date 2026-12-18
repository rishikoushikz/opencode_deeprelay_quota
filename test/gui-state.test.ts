import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { test } from "node:test"

const require = createRequire(import.meta.url)

interface FakeSignal {
    Fire(...args: unknown[]): void
    Version(): number
    Connect(callback: () => void): { Disconnect(): void }
}

function fakeSignal(): FakeSignal {
    let version = 0
    const callbacks: Array<() => void> = []
    return {
        Fire() {
            version += 1
            for (const callback of [...callbacks]) callback()
        },
        Version: () => version,
        Connect(callback) {
            callbacks.push(callback)
            return {
                Disconnect() {
                    const index = callbacks.indexOf(callback)
                    if (index >= 0) callbacks.splice(index, 1)
                },
            }
        },
    }
}

interface FakeCtx {
    options?: Record<string, unknown>
    rpc: (
        id: string,
        method: string,
        input: unknown,
    ) => Promise<{ ok: boolean; status: number; json?: unknown; error?: string }>
    disposed: FakeSignal
    connected: FakeSignal
}

function fakeCtx(
    options: Record<string, unknown>,
    rpc: FakeCtx["rpc"],
): FakeCtx {
    const store = new Map<string, unknown>()
    const ctx: FakeCtx = { options, rpc, disposed: fakeSignal(), connected: fakeSignal() }
    const target = ctx as unknown as Record<string, unknown>
    target.CreateSignal = () => {
        const created = fakeSignal()
        return { Version: created.Version, Fire: created.Fire }
    }
    target.Disposing = ctx.disposed
    target.GetService = (name: string) => {
        if (name === "Server") {
            return {
                RpcAsync: (id: string, method: string, input: unknown) => ctx.rpc(id, method, input),
                Connected: ctx.connected,
            }
        }
        if (name === "Store") {
            return {
                Memory: (key: string, initial: unknown) => {
                    if (!store.has(key)) store.set(key, initial)
                    return {
                        Get: () => store.get(key),
                        Set: (value: unknown) => {
                            store.set(key, value)
                        },
                    }
                },
            }
        }
        throw new Error(`unexpected service ${name}`)
    }
    return ctx
}

const { startQuota, readInterval, DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS, MAX_INTERVAL_MS } = require(
    "../gui/state.js",
) as {
    startQuota: (ctx: unknown) => {
        state: () => {
            snapshot: unknown
            failure: { kind: string; message: string } | null
            stale: boolean
            loading: boolean
        }
        refresh: (force?: boolean) => Promise<void>
        version: () => number
        stop: () => void
    }
    readInterval: (options: Record<string, unknown> | undefined) => number
    DEFAULT_INTERVAL_MS: number
    MIN_INTERVAL_MS: number
    MAX_INTERVAL_MS: number
}

const SNAPSHOT = { fetchedAt: 1, subscribed: true, status: "active", meters: {} }

test("interval option is clamped and defaults safely", () => {
    assert.equal(readInterval(undefined), DEFAULT_INTERVAL_MS)
    assert.equal(readInterval({ refreshIntervalMs: 5 }), MIN_INTERVAL_MS)
    assert.equal(readInterval({ refreshIntervalMs: 10_000_000 }), MAX_INTERVAL_MS)
    assert.equal(readInterval({ refreshIntervalMs: "30000" }), 30_000)
    assert.equal(readInterval({ refreshIntervalMs: "nope" }), DEFAULT_INTERVAL_MS)
})

test("poller reads quota over RPC and stores the snapshot", async () => {
    const calls: Array<{ id: string; method: string; input: unknown }> = []
    const ctx = fakeCtx({ refreshIntervalMs: 60_000 }, async (id, method, input) => {
        calls.push({ id, method, input })
        // The host wraps the RPC handler result in `{ output: ... }`.
        return { ok: true, status: 200, json: { output: { snapshot: SNAPSHOT, stale: false } } }
    })
    const quota = startQuota(ctx)
    try {
        await quota.refresh(false)
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(calls.length, 1, "the initial read and refresh share one request")
        assert.deepEqual(calls[0], { id: "deeprelay-quota", method: "read", input: { force: false } })
        const state = quota.state()
        assert.deepEqual(state.snapshot, SNAPSHOT)
        assert.equal(state.failure, null)
        assert.equal(state.stale, false)
        assert.equal(state.loading, false)
        assert.ok(quota.version() >= 2, "every state write fires the redraw signal")
    } finally {
        quota.stop()
    }
})

test("forced refresh forwards force and failures keep the last snapshot", async () => {
    const calls: unknown[] = []
    let fail = false
    const ctx = fakeCtx({}, async (_id, _method, input) => {
        calls.push(input)
        if (fail) throw new Error("offline")
        return { ok: true, status: 200, json: { snapshot: SNAPSHOT, stale: false } }
    })
    const quota = startQuota(ctx)
    try {
        await quota.refresh(false)
        await new Promise((resolve) => setImmediate(resolve))
        fail = true
        await quota.refresh(true)
        const state = quota.state()
        assert.deepEqual(calls.at(-1), { force: true })
        assert.deepEqual(state.snapshot, SNAPSHOT, "last good snapshot survives")
        assert.equal(state.stale, true)
        assert.equal(state.failure?.kind, "network")
        assert.equal(state.failure?.message, "offline")
    } finally {
        quota.stop()
    }
})

test("an HTTP error response becomes a typed network failure", async () => {
    const ctx = fakeCtx({}, async () => ({ ok: false, status: 503, error: "RPC unavailable" }))
    const quota = startQuota(ctx)
    try {
        await quota.refresh(false)
        const state = quota.state()
        assert.equal(state.snapshot, null)
        assert.equal(state.stale, false)
        assert.equal(state.failure?.kind, "network")
        assert.equal(state.failure?.message, "RPC unavailable")
    } finally {
        quota.stop()
    }
})

test("disposing stops the poller and disconnects listeners", async () => {
    let reads = 0
    const ctx = fakeCtx({}, async () => {
        reads += 1
        return { ok: true, status: 200, json: { snapshot: SNAPSHOT, stale: false } }
    })
    const quota = startQuota(ctx)
    try {
        await quota.refresh(false)
        await new Promise((resolve) => setImmediate(resolve))
        const before = reads
        ctx.disposed.Fire()
        await quota.refresh(true)
        assert.equal(reads, before, "no reads after dispose")
    } finally {
        quota.stop()
    }
})

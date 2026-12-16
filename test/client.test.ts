import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { SubscriptionCache, fetchSubscription, type FetchSubscriptionInput } from "../src/core/client.ts"
import { parseSubscription } from "../src/core/parse.ts"
import type { QuotaSnapshot } from "../src/core/types.ts"

const BASE = "https://api.deeprelay.ai/v1"
const KEY = "deeprelay_live_test_key_value"

function fixtureText(name: string): string {
    return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")
}

function jsonResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(body, { status, headers: { "content-type": "application/json", ...headers } })
}

interface Call {
    url: string
    init: RequestInit
}

function recorder(response: Response | (() => Response | Promise<Response>)): {
    fetchImpl: typeof fetch
    calls: Call[]
} {
    const calls: Call[] = []
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), init: init ?? {} })
        return typeof response === "function" ? await response() : response
    }) as unknown as typeof fetch
    return { fetchImpl: impl, calls }
}

function input(overrides: Partial<FetchSubscriptionInput> = {}): FetchSubscriptionInput {
    return { apiKey: KEY, baseUrl: BASE, timeoutMs: 8000, ...overrides }
}

test("sends a bearer token to the documented endpoint", async () => {
    const { fetchImpl, calls } = recorder(jsonResponse(fixtureText("plus-active.json")))
    const result = await fetchSubscription(input({ fetchImpl }))

    assert.equal(result.ok, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.url, "https://api.deeprelay.ai/v1/billing/subscription")
    assert.equal(calls[0]?.init.method, "GET")

    const headers = calls[0]?.init.headers as Record<string, string>
    assert.equal(headers.Authorization, `Bearer ${KEY}`)
    assert.equal(headers.Accept, "application/json")
})

test("refuses to call the API without a key", async () => {
    const { fetchImpl, calls } = recorder(jsonResponse("{}"))
    const result = await fetchSubscription(input({ apiKey: "   ", fetchImpl }))

    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.failure.kind, "missing_key")
    assert.equal(calls.length, 0)
})

test("classifies HTTP failures", async () => {
    const cases: readonly [number, string, string, string][] = [
        [401, "problem-401.json", "unauthorized", "req_01HQ8Z3K4M5N6P7Q8R9S0T"],
        [403, "problem-403.json", "forbidden", "req_01HQ8Z3K4M5N6P7Q8R9S1U"],
        [404, "problem-401.json", "not_found", ""],
        [429, "problem-401.json", "rate_limited", ""],
        [500, "malformed.json", "server_error", ""],
        [418, "problem-401.json", "unknown", ""],
    ]

    for (const [status, file, kind, requestId] of cases) {
        const { fetchImpl } = recorder(jsonResponse(fixtureText(file), status))
        const result = await fetchSubscription(input({ fetchImpl }))
        assert.equal(result.ok, false, `${status} should fail`)
        if (result.ok) continue
        assert.equal(result.failure.kind, kind, String(status))
        assert.equal(result.failure.status, status)
        if (requestId !== "") assert.equal(result.failure.requestId, requestId)
        assert.ok(!result.failure.message.includes(KEY), "message must never contain the key")
    }
})

test("reads Retry-After on a rate limit", async () => {
    const { fetchImpl } = recorder(jsonResponse(fixtureText("problem-401.json"), 429, { "retry-after": "12" }))
    const result = await fetchSubscription(input({ fetchImpl }))
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.failure.retryAfterMs, 12_000)
})

test("a timeout is reported, not thrown", async () => {
    const aborting = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        // Mimic fetch rejecting on an aborted signal.
        const error = new Error("The operation was aborted")
        error.name = "TimeoutError"
        void init
        throw error
    }) as unknown as typeof fetch

    const result = await fetchSubscription(input({ fetchImpl: aborting, timeoutMs: 2500 }))
    assert.equal(result.ok, false)
    if (!result.ok) {
        assert.equal(result.failure.kind, "timeout")
        assert.match(result.failure.message, /3s|2s/)
    }
})

test("a network error is reported, not thrown", async () => {
    const failing = (async () => {
        throw new TypeError("fetch failed")
    }) as unknown as typeof fetch

    const result = await fetchSubscription(input({ fetchImpl: failing }))
    assert.equal(result.ok, false)
    if (!result.ok) {
        assert.equal(result.failure.kind, "network")
        assert.match(result.failure.message, /fetch failed/)
    }
})

test("invalid JSON is an invalid_response", async () => {
    const { fetchImpl } = recorder(new Response("<html>oops</html>", { status: 200 }))
    const result = await fetchSubscription(input({ fetchImpl }))
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.failure.kind, "invalid_response")
})

test("cache serves a second call from memory inside the TTL", async () => {
    const { fetchImpl, calls } = recorder(jsonResponse(fixtureText("plus-active.json")))
    let now = 1_000
    const cache = new SubscriptionCache({
        apiKey: KEY,
        baseUrl: BASE,
        timeoutMs: 8000,
        cacheTtlMs: 55_000,
        fetchImpl,
        now: () => now,
    })

    const first = await cache.load()
    assert.equal(first.snapshot?.plan.name, "Plus")
    assert.equal(calls.length, 1)

    now += 30_000
    const second = await cache.load()
    assert.equal(second.snapshot?.plan.name, "Plus")
    assert.equal(calls.length, 1, "no refetch inside the TTL")

    now += 30_000
    await cache.load()
    assert.equal(calls.length, 2, "refetch after the TTL")
})

test("force bypasses the cache", async () => {
    const { fetchImpl, calls } = recorder(jsonResponse(fixtureText("plus-active.json")))
    const cache = new SubscriptionCache({
        apiKey: KEY,
        baseUrl: BASE,
        timeoutMs: 8000,
        cacheTtlMs: 55_000,
        fetchImpl,
        now: () => 1_000,
    })

    await cache.load()
    await cache.load(true)
    assert.equal(calls.length, 2)
})

test("a failed refresh keeps the last good snapshot, flagged stale", async () => {
    let healthy = true
    const { fetchImpl, calls } = recorder(() =>
        healthy ? jsonResponse(fixtureText("plus-active.json")) : jsonResponse(fixtureText("problem-401.json"), 401),
    )
    let now = 1_000
    const cache = new SubscriptionCache({
        apiKey: KEY,
        baseUrl: BASE,
        timeoutMs: 8000,
        cacheTtlMs: 55_000,
        fetchImpl,
        now: () => now,
        backoffBaseMs: 60_000,
        backoffMaxMs: 300_000,
    })

    await cache.load()
    healthy = false
    now += 60_000

    const failed = await cache.load()
    assert.equal(calls.length, 2)
    assert.equal(failed.stale, true)
    assert.equal(failed.failure?.kind, "unauthorized")
    assert.equal(failed.snapshot?.plan.name, "Plus", "last good data survives")

    // Backoff: the next attempt is deferred instead of hammering the API.
    now += 1_000
    const deferred = await cache.load()
    assert.equal(calls.length, 2, "no fetch during backoff")
    assert.equal(deferred.stale, true)

    // A forced refresh still goes out.
    await cache.load(true)
    assert.equal(calls.length, 3)
})

test("a success resets the failure count and backoff", async () => {
    let healthy = false
    const { fetchImpl, calls } = recorder(() =>
        healthy ? jsonResponse(fixtureText("plus-active.json")) : jsonResponse(fixtureText("problem-401.json"), 401),
    )
    let now = 1_000
    const cache = new SubscriptionCache({
        apiKey: KEY,
        baseUrl: BASE,
        timeoutMs: 8000,
        cacheTtlMs: 0,
        fetchImpl,
        now: () => now,
        backoffBaseMs: 1_000,
        backoffMaxMs: 4_000,
    })

    await cache.load()
    assert.equal(cache.lastFailure?.kind, "unauthorized")

    healthy = true
    now += 1_000
    const ok = await cache.load()
    assert.equal(ok.failure, null)
    assert.equal(ok.snapshot?.plan.name, "Plus")
    assert.equal(cache.lastFailure, null)

    now += 1
    await cache.load()
    assert.equal(calls.length, 3)
})

test("concurrent loads share one request", async () => {
    let resolve!: (response: Response) => void
    const pending = new Promise<Response>((done) => {
        resolve = done
    })
    const { fetchImpl, calls } = recorder(() => pending)

    const cache = new SubscriptionCache({
        apiKey: KEY,
        baseUrl: BASE,
        timeoutMs: 8000,
        cacheTtlMs: 55_000,
        fetchImpl,
        now: () => 1_000,
    })

    const a = cache.load()
    const b = cache.load()
    resolve(jsonResponse(fixtureText("plus-active.json")))
    const [first, second] = await Promise.all([a, b])

    assert.equal(calls.length, 1)
    assert.equal(first.snapshot?.plan.name, second.snapshot?.plan.name)
})

test("normalized snapshot round-trips through JSON (for /quota json)", () => {
    const raw = JSON.parse(fixtureText("plus-active.json")) as unknown
    const result = parseSubscription(raw, { now: 1 })
    assert.equal(result.ok, true)
    if (!result.ok) return
    const snapshot: QuotaSnapshot = JSON.parse(JSON.stringify(result.value)) as QuotaSnapshot
    assert.equal(snapshot.meters.monthlyInput.percent, result.value.meters.monthlyInput.percent)
})

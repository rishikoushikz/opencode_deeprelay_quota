import { failure } from "./config.ts"
import { parseSubscription } from "./parse.ts"
import type { ParseResult, QuotaFailure, QuotaSnapshot } from "./types.ts"

export const SUBSCRIPTION_PATH = "/billing/subscription"

export interface FetchSubscriptionInput {
    readonly apiKey: string
    readonly baseUrl: string
    readonly timeoutMs: number
    readonly signal?: AbortSignal | undefined
    /** Injected for tests; defaults to the global `fetch`. */
    readonly fetchImpl?: typeof fetch | undefined
}

function isAbort(error: unknown): boolean {
    return (
        (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) ||
        (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError")
    )
}

function retryAfterMs(headers: Headers): number | undefined {
    const raw = headers.get("retry-after-ms")
    if (raw !== null) {
        const parsed = Number(raw)
        if (Number.isFinite(parsed) && parsed >= 0) return parsed
    }
    const seconds = headers.get("retry-after")
    if (seconds !== null) {
        const parsed = Number(seconds)
        if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 1000)
    }
    return undefined
}

/** RFC 9457 problem document, or an OpenAI error envelope, reduced to safe text. */
function describeError(raw: string): { message: string; requestId?: string } {
    let title: string | undefined
    let detail: string | undefined
    let requestId: string | undefined

    try {
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed === "object" && parsed !== null) {
            const body = parsed as Record<string, unknown>
            title = typeof body.title === "string" ? body.title : undefined
            detail = typeof body.detail === "string" ? body.detail : undefined
            requestId = typeof body.request_id === "string" ? body.request_id : undefined
            const error = body.error
            if (typeof error === "object" && error !== null) {
                const envelope = error as Record<string, unknown>
                detail ??= typeof envelope.message === "string" ? envelope.message : undefined
            }
        }
    } catch {
        // Non-JSON error body: fall through to the raw excerpt.
    }

    const message = detail ?? title ?? (raw.trim().slice(0, 200) || "No details returned.")
    return requestId === undefined ? { message } : { message, requestId }
}

/** Maps one HTTP status to the failure the TUI shows. */
export function failureForStatus(status: number, headers: Headers, message: string, requestId?: string): QuotaFailure {
    const extra = { status, ...(requestId === undefined ? {} : { requestId }) }
    switch (status) {
        case 401:
            return failure(
                "unauthorized",
                `Authentication failed (401): ${message} Check that DEEPRELAY_API_KEY is a valid deeprelay_live_ key.`,
                extra,
            )
        case 403:
            return failure(
                "forbidden",
                `Access denied (403): ${message} The key needs the billing:read scope.`,
                extra,
            )
        case 404:
            return failure("not_found", `No subscription record (404): ${message}`, extra)
        case 429: {
            const wait = retryAfterMs(headers)
            return failure("rate_limited", `Rate limited (429): ${message}`, {
                ...extra,
                ...(wait === undefined ? {} : { retryAfterMs: wait }),
            })
        }
        default:
            if (status >= 500) {
                return failure("server_error", `DeepRelay is unavailable (${status}): ${message}`, extra)
            }
            return failure("unknown", `Unexpected response (${status}): ${message}`, extra)
    }
}

const MAX_BODY_BYTES = 2 * 1024 * 1024

async function readBody(response: Response): Promise<string> {
    const text = await response.text()
    return text.length > MAX_BODY_BYTES ? text.slice(0, MAX_BODY_BYTES) : text
}

/**
 * Calls `GET /v1/billing/subscription` once and normalizes the result.
 *
 * Resolves to a typed failure for every anticipated problem (missing key,
 * auth, network, timeout, invalid body) instead of throwing, so the caller can
 * always render something.
 */
export async function fetchSubscription(input: FetchSubscriptionInput): Promise<ParseResult> {
    if (input.apiKey.trim() === "") {
        return { ok: false, failure: failure("missing_key", "DEEPRELAY_API_KEY is not set.") }
    }

    const fetchImpl = input.fetchImpl ?? fetch
    const timeout = AbortSignal.timeout(input.timeoutMs)
    const signal =
        input.signal === undefined
            ? timeout
            : typeof AbortSignal.any === "function"
              ? AbortSignal.any([timeout, input.signal])
              : timeout

    let response: Response
    try {
        response = await fetchImpl(`${input.baseUrl}${SUBSCRIPTION_PATH}`, {
            method: "GET",
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${input.apiKey}`,
            },
            signal,
        })
    } catch (error) {
        if (isAbort(error)) {
            return {
                ok: false,
                failure: failure("timeout", `DeepRelay did not answer within ${Math.round(input.timeoutMs / 1000)}s.`),
            }
        }
        const reason = error instanceof Error ? error.message : "unknown network error"
        return { ok: false, failure: failure("network", `Could not reach DeepRelay: ${reason}`) }
    }

    let raw: string
    try {
        raw = await readBody(response)
    } catch (error) {
        if (isAbort(error)) {
            return {
                ok: false,
                failure: failure("timeout", `DeepRelay did not finish answering within ${Math.round(input.timeoutMs / 1000)}s.`),
            }
        }
        return { ok: false, failure: failure("network", "The DeepRelay response could not be read.") }
    }

    if (!response.ok) {
        const { message, requestId } = describeError(raw)
        return { ok: false, failure: failureForStatus(response.status, response.headers, message, requestId) }
    }

    let body: unknown
    try {
        body = JSON.parse(raw)
    } catch {
        return {
            ok: false,
            failure: failure("invalid_response", "DeepRelay returned a body that is not valid JSON."),
        }
    }

    return parseSubscription(body)
}

export interface CacheLoadResult {
    readonly snapshot: QuotaSnapshot | null
    readonly failure: QuotaFailure | null
    /** True when `snapshot` is retained data and the newest refresh failed. */
    readonly stale: boolean
}

export interface SubscriptionCacheOptions extends Omit<FetchSubscriptionInput, "signal"> {
    readonly cacheTtlMs: number
    readonly now?: (() => number) | undefined
    /** Base delay after the first consecutive failure. Defaults to 60s. */
    readonly backoffBaseMs?: number | undefined
    /** Ceiling for the backoff delay. Defaults to 5 minutes. */
    readonly backoffMaxMs?: number | undefined
}

/**
 * TTL cache with single-flight dedupe and failure backoff.
 *
 * A failed refresh never discards the last good snapshot: it is returned
 * flagged `stale`, so quota figures stay visible while DeepRelay is down.
 */
export class SubscriptionCache {
    private snapshot: QuotaSnapshot | null = null
    private failure: QuotaFailure | null = null
    private fetchedAt = 0
    private inFlight: Promise<CacheLoadResult> | null = null
    private consecutiveFailures = 0
    private nextAttemptAt = 0
    private readonly options: SubscriptionCacheOptions
    private readonly now: () => number
    private readonly backoffBaseMs: number
    private readonly backoffMaxMs: number

    constructor(options: SubscriptionCacheOptions) {
        this.options = options
        this.now = options.now ?? Date.now
        this.backoffBaseMs = options.backoffBaseMs ?? 60_000
        this.backoffMaxMs = options.backoffMaxMs ?? 5 * 60_000
    }

    get lastFailure(): QuotaFailure | null {
        return this.failure
    }

    /** True when a refresh would hit the TTL or the backoff window. */
    isFresh(): boolean {
        if (this.snapshot === null) return false
        return this.now() - this.fetchedAt < this.options.cacheTtlMs
    }

    private snapshotResult(): CacheLoadResult {
        return { snapshot: this.snapshot, failure: this.failure, stale: false }
    }

    async load(force = false): Promise<CacheLoadResult> {
        const now = this.now()

        if (!force) {
            if (this.isFresh()) return this.snapshotResult()
            if (now < this.nextAttemptAt && this.snapshot !== null) {
                return { snapshot: this.snapshot, failure: this.failure, stale: true }
            }
        }
        if (this.inFlight !== null) return this.inFlight

        this.inFlight = this.run().finally(() => {
            this.inFlight = null
        })
        return this.inFlight
    }

    private async run(): Promise<CacheLoadResult> {
        const result = await fetchSubscription({
            apiKey: this.options.apiKey,
            baseUrl: this.options.baseUrl,
            timeoutMs: this.options.timeoutMs,
            ...(this.options.fetchImpl === undefined ? {} : { fetchImpl: this.options.fetchImpl }),
        })

        if (result.ok) {
            this.snapshot = result.value
            this.failure = null
            this.fetchedAt = this.now()
            this.consecutiveFailures = 0
            this.nextAttemptAt = 0
            return this.snapshotResult()
        }

        this.failure = result.failure
        this.consecutiveFailures += 1
        const delay = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** (this.consecutiveFailures - 1))
        this.nextAttemptAt = this.now() + delay

        if (this.snapshot === null) return { snapshot: null, failure: this.failure, stale: false }
        return { snapshot: this.snapshot, failure: this.failure, stale: true }
    }

    /** Drops cached data and backoff state, e.g. after the API key changes. */
    reset(): void {
        this.snapshot = null
        this.failure = null
        this.fetchedAt = 0
        this.consecutiveFailures = 0
        this.nextAttemptAt = 0
    }
}

import type { FailureKind, QuotaFailure } from "./types.ts"

export const DEFAULT_BASE_URL = "https://api.deeprelay.ai/v1"
export const DEFAULT_REFRESH_INTERVAL_MS = 60_000
export const DEFAULT_TIMEOUT_MS = 8_000
export const DEFAULT_CACHE_TTL_MS = 55_000
export const MAX_TIMEOUT_MS = 60_000
export const MIN_REFRESH_INTERVAL_MS = 15_000

/** Green at or above this percent remaining. */
export const WARN_THRESHOLD_PERCENT = 50
/** Red below this percent remaining. */
export const CRITICAL_THRESHOLD_PERCENT = 20

export interface QuotaConfig {
    /** Only `DEEPRELAY_API_KEY` is read; no fallback variable is accepted. */
    readonly apiKey: string | null
    readonly baseUrl: string
    readonly refreshIntervalMs: number
    readonly timeoutMs: number
    readonly cacheTtlMs: number
    readonly warnPercent: number
    readonly criticalPercent: number
    /** `full` labels every meter; `compact` shows the numbers only. */
    readonly footerStyle: "full" | "compact"
    /** Show the wallet balance in the footer, not only in `/quota`. */
    readonly showWalletInFooter: boolean
    /**
     * Mirror the footer onto the very bottom row. Off by default: that row also
     * carries OpenCode's MCP, plugin and version indicators, and a quota line
     * there is unreadable.
     */
    readonly homeFooter: boolean
    /** Log one line per refresh to the OpenCode log. Never logs the key. */
    readonly debug: boolean
}

export interface ResolveConfigInput {
    readonly options?: Record<string, unknown> | undefined
    readonly env?: Record<string, string | undefined> | undefined
}

function text(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function integer(value: unknown, fallback: number, min: number, max: number): number {
    const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(max, Math.max(min, Math.round(parsed)))
}

function percent(value: unknown, fallback: number): number {
    const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 100) return fallback
    return parsed
}

/**
 * Reads an environment variable without assuming a Node runtime.
 *
 * A GUI plugin runs in a browser window, where `process` is not defined. Any
 * unguarded `process.env` read there throws at module scope and takes the whole
 * plugin down, so the lookup is guarded here once for every caller.
 */
export function readEnv(name: string): string | undefined {
    const env = typeof process === "undefined" ? undefined : process.env
    const value = env?.[name]
    return typeof value === "string" ? value : undefined
}

/**
 * Resolves plugin options and the environment into one config object.
 *
 * The API key comes from `DEEPRELAY_API_KEY` only. An `apiKey` option is
 * deliberately ignored so a key can never be committed in `opencode.jsonc`.
 */
export function resolveConfig(input: ResolveConfigInput = {}): QuotaConfig {
    const options = input.options ?? {}
    // `env: {}` in a browser window: there is no environment there, and the GUI
    // never needs the key because it reads quota over RPC.
    const env = input.env ?? { DEEPRELAY_API_KEY: readEnv("DEEPRELAY_API_KEY") }

    const warnPercent = percent(options.warnPercent, WARN_THRESHOLD_PERCENT)
    const requestedCritical = percent(options.criticalPercent, CRITICAL_THRESHOLD_PERCENT)

    return {
        apiKey: text(env.DEEPRELAY_API_KEY) ?? null,
        baseUrl: (text(options.baseUrl) ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
        refreshIntervalMs: integer(
            options.refreshIntervalMs,
            DEFAULT_REFRESH_INTERVAL_MS,
            MIN_REFRESH_INTERVAL_MS,
            3_600_000,
        ),
        timeoutMs: integer(options.timeoutMs, DEFAULT_TIMEOUT_MS, 1_000, MAX_TIMEOUT_MS),
        cacheTtlMs: integer(options.cacheTtlMs, DEFAULT_CACHE_TTL_MS, 0, 3_600_000),
        warnPercent,
        criticalPercent: Math.max(1, Math.min(requestedCritical, warnPercent - 1)),
        footerStyle: options.footerStyle === "compact" ? "compact" : "full",
        showWalletInFooter: options.showWalletInFooter === true,
        homeFooter: options.homeFooter === true,
        debug: options.debug === true,
    }
}

export function failure(kind: FailureKind, message: string, extra: Omit<QuotaFailure, "kind" | "message"> = {}): QuotaFailure {
    return { kind, message, ...extra }
}

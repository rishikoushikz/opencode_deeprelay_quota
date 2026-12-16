/** Meter identifiers, in display order. */
export type MeterId = "monthlyInput" | "monthlyOutput" | "weeklyInput" | "weeklyOutput" | "backstop"

/** How healthy a meter is. Drives the footer color. */
export type QuotaLevel = "ok" | "warn" | "critical" | "unknown" | "none" | "unavailable"

export interface Meter {
    readonly id: MeterId
    /** `null` when the server reports no cap (unlimited) or the meter is unavailable. */
    readonly limit: number | null
    readonly used: number | null
    readonly remaining: number | null
    /** Percent of the allowance left, 0..100. `null` when there is no cap. */
    readonly percent: number | null
    readonly unit: "tokens" | "microCents"
}

export interface ModelUsage {
    readonly model: string
    readonly inputTokens: number
    readonly cachedInputTokens: number
    readonly outputTokens: number
    /** A model's quota multiplier, in thousandths. `1000` means x1. */
    readonly usageFactorMilli: number
    readonly weightedInputTokens: number
    readonly weightedOutputTokens: number
}

export interface PlanInfo {
    readonly key: string | null
    readonly name: string
    readonly priceCents: number | null
    readonly currency: string | null
    readonly interval: string | null
    readonly intervalCount: number | null
}

export interface WalletInfo {
    readonly balanceCents: number
    readonly spendableCents: number
    readonly freeCreditCents: number
    readonly pendingDepositCents: number
}

export interface PaygEstimate {
    readonly listMicroCents: number
    readonly uncachedMicroCents: number
    readonly inputTokens: number
    readonly cachedInputTokens: number
}

export interface SearchMeter {
    /** Searches *used* this period, not remaining. */
    readonly used: number
    readonly limit: number
}

/** A normalized, display-ready view of one `GET /v1/billing/subscription` response. */
export interface QuotaSnapshot {
    /** Epoch ms when this snapshot was produced. */
    readonly fetchedAt: number
    readonly subscribed: boolean
    readonly status: string | null
    readonly underReview: boolean
    readonly cancelAtPeriodEnd: boolean
    readonly renewFromBalance: boolean
    readonly plan: PlanInfo
    /** End of the billing period: when the monthly meters reset. Epoch ms. */
    readonly periodEnd: number | null
    /** When both weekly meters reset. Epoch ms. */
    readonly weekResetsAt: number | null
    readonly meters: Readonly<Record<MeterId, Meter>>
    readonly searches: SearchMeter | null
    readonly wallet: WalletInfo | null
    readonly recentPaygCalls24h: number | null
    readonly paygEstimate: PaygEstimate | null
    readonly byModel: readonly ModelUsage[]
    readonly weeklyByModel: readonly ModelUsage[]
    /** Worst level across the enforced meters. */
    readonly overall: QuotaLevel
    /**
     * False when the org is subscribed but the server could not read its usage
     * meter. Absent usage is never a statement that nothing was used.
     */
    readonly meterAvailable: boolean
}

export type FailureKind =
    | "missing_key"
    | "unauthorized"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "server_error"
    | "timeout"
    | "network"
    | "invalid_response"
    | "unknown"

/** A recoverable problem. Never thrown into OpenCode; always rendered as state. */
export interface QuotaFailure {
    readonly kind: FailureKind
    /** Safe to display: never contains the API key. */
    readonly message: string
    readonly status?: number
    /** RFC 9457 `request_id`, useful for support. */
    readonly requestId?: string
    readonly retryAfterMs?: number
}

export type ParseResult =
    | { readonly ok: true; readonly value: QuotaSnapshot }
    | { readonly ok: false; readonly failure: QuotaFailure }

/** What the TUI renders: either fresh/stale data, or a problem, or nothing yet. */
export interface QuotaState {
    readonly snapshot: QuotaSnapshot | null
    readonly failure: QuotaFailure | null
    readonly stale: boolean
    readonly loading: boolean
}

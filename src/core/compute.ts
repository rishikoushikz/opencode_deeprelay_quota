import type { Meter, MeterId, PlanInfo, QuotaLevel, QuotaSnapshot, SearchMeter, WalletInfo } from "./types.ts"

export interface Thresholds {
    readonly warnPercent: number
    readonly criticalPercent: number
}

export const DEFAULT_THRESHOLDS: Thresholds = { warnPercent: 50, criticalPercent: 20 }

/** Quota figures arrive as weighted tokens, in the units the server gates on. */
export interface QuotaFigures {
    readonly inputTokensMonthly: number | null
    readonly outputTokensMonthly: number | null
    readonly weeklyInputTokens: number | null
    readonly weeklyOutputTokens: number | null
    readonly maxUsageMicroCents: number | null
    readonly searchesMonthly: number | null
}

export interface UsageFigures {
    readonly weightedInputTokens: number | null
    readonly weightedOutputTokens: number | null
    readonly weeklyWeightedInputTokens: number | null
    readonly weeklyWeightedOutputTokens: number | null
    readonly costMicroCents: number | null
    readonly searches: number | null
}

export function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min
    return Math.min(max, Math.max(min, value))
}

/**
 * A meter with no positive limit is unlimited, not exhausted: the server
 * reports `0` for a cap it does not enforce. `remaining` is clamped at 0 so an
 * overshoot never renders as a negative allowance.
 */
export function buildMeter(id: MeterId, limit: number | null, used: number | null, unit: Meter["unit"]): Meter {
    if (limit === null || limit <= 0) {
        return { id, limit: null, used, remaining: null, percent: null, unit }
    }
    const spent = used === null ? null : clamp(used, 0, Number.MAX_SAFE_INTEGER)
    const remaining = spent === null ? null : clamp(limit - spent, 0, limit)
    return {
        id,
        limit,
        used: spent,
        remaining,
        percent: remaining === null ? null : round((remaining / limit) * 100, 6),
        unit,
    }
}

export function round(value: number, digits: number): number {
    const factor = 10 ** digits
    return Math.round(value * factor) / factor
}

/** Percent left, floored, so the display can never overstate what remains. */
export function percentLeft(meter: Meter, digits: number = 0): number | null {
    if (meter.percent === null) return null
    const factor = 10 ** digits
    return Math.floor(meter.percent * factor) / factor
}

export function levelFor(percent: number | null, thresholds: Thresholds = DEFAULT_THRESHOLDS): QuotaLevel {
    if (percent === null) return "unknown"
    if (percent >= thresholds.warnPercent) return "ok"
    if (percent >= thresholds.criticalPercent) return "warn"
    return "critical"
}

export function meterLevel(meter: Meter, thresholds: Thresholds = DEFAULT_THRESHOLDS): QuotaLevel {
    return levelFor(percentLeft(meter, 6), thresholds)
}

const SEVERITY: Record<QuotaLevel, number> = {
    none: 0,
    unavailable: 0,
    unknown: 0,
    ok: 1,
    warn: 2,
    critical: 3,
}

/** Worst level across every enforced meter. */
export function worst(levels: readonly QuotaLevel[]): QuotaLevel {
    let result: QuotaLevel = "ok"
    let best = -1
    for (const level of levels) {
        const severity = SEVERITY[level]
        if (severity > best) {
            best = severity
            result = level
        }
    }
    return result
}

export interface BuildSnapshotInput {
    readonly now: number
    readonly subscribed: boolean
    readonly status: string | null
    readonly underReview: boolean
    readonly cancelAtPeriodEnd: boolean
    readonly renewFromBalance: boolean
    readonly plan: PlanInfo
    readonly periodEnd: number | null
    readonly weekResetsAt: number | null
    readonly quota: QuotaFigures
    /** `null` when the server omitted `usage`: the meter could not be read. */
    readonly usage: UsageFigures | null
    readonly wallet: WalletInfo | null
    readonly recentPaygCalls24h: number | null
    readonly paygEstimate: QuotaSnapshot["paygEstimate"]
    readonly searches: SearchMeter | null
    readonly byModel: QuotaSnapshot["byModel"]
    readonly weeklyByModel: QuotaSnapshot["weeklyByModel"]
    readonly thresholds?: Thresholds
}

/**
 * Turns verified API figures into the shape the TUI renders.
 *
 * Weighted, not raw: `usage.weighted_*` is already multiplied by each model's
 * usage factor, which is exactly what the server gates on. Raw token counts in
 * `by_model` are display detail only and never feed the meters.
 */
export function buildSnapshot(input: BuildSnapshotInput): QuotaSnapshot {
    const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS
    const q = input.quota
    const u = input.usage
    const meterAvailable = input.subscribed ? u !== null : false

    const meters: Record<MeterId, Meter> = {
        monthlyInput: buildMeter("monthlyInput", q.inputTokensMonthly, u?.weightedInputTokens ?? null, "tokens"),
        monthlyOutput: buildMeter("monthlyOutput", q.outputTokensMonthly, u?.weightedOutputTokens ?? null, "tokens"),
        weeklyInput: buildMeter("weeklyInput", q.weeklyInputTokens, u?.weeklyWeightedInputTokens ?? null, "tokens"),
        weeklyOutput: buildMeter("weeklyOutput", q.weeklyOutputTokens, u?.weeklyWeightedOutputTokens ?? null, "tokens"),
        backstop: buildMeter("backstop", q.maxUsageMicroCents, u?.costMicroCents ?? null, "microCents"),
    }

    const overall: QuotaLevel = !input.subscribed
        ? "none"
        : !meterAvailable
          ? "unavailable"
          : worst(ENFORCED_METERS.map((id) => meterLevel(meters[id], thresholds)))

    return {
        fetchedAt: input.now,
        subscribed: input.subscribed,
        status: input.status,
        underReview: input.underReview,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        renewFromBalance: input.renewFromBalance,
        plan: input.plan,
        periodEnd: input.periodEnd,
        weekResetsAt: input.weekResetsAt,
        meters,
        searches: input.searches,
        wallet: input.wallet,
        recentPaygCalls24h: input.recentPaygCalls24h,
        paygEstimate: input.paygEstimate,
        byModel: input.byModel,
        weeklyByModel: input.weeklyByModel,
        overall,
        meterAvailable,
    }
}

/** The meters the server enforces and the footer colors. Searches are informational. */
export const ENFORCED_METERS: readonly MeterId[] = ["monthlyInput", "monthlyOutput", "weeklyInput", "weeklyOutput", "backstop"]

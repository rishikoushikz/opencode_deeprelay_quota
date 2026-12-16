import { buildSnapshot, clamp } from "./compute.ts"
import { failure } from "./config.ts"
import type {
    Meter,
    ModelUsage,
    PaygEstimate,
    PlanInfo,
    ParseResult,
    QuotaFailure,
    QuotaSnapshot,
    SearchMeter,
    WalletInfo,
} from "./types.ts"

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Reads a field by any of several names. The REST API answers in snake_case
 * while the generated SDK documents camelCase, so both are accepted and a
 * naming change can never silently zero the display.
 */
function field(source: Json, ...names: readonly string[]): unknown {
    for (const name of names) {
        if (name in source) return source[name]
    }
    return undefined
}

function num(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

function nonNegative(value: unknown): number | null {
    const parsed = num(value)
    if (parsed === null) return null
    return clamp(parsed, 0, Number.MAX_SAFE_INTEGER)
}

function bool(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback
}

function str(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null
}

/** RFC 3339 to epoch ms. An unparseable date becomes `null`, never `NaN`. */
function timestamp(value: unknown): number | null {
    const raw = str(value)
    if (raw === null) return null
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) ? parsed : null
}

function plan(value: unknown): PlanInfo {
    if (!isObject(value)) {
        return { key: null, name: "Unknown plan", priceCents: null, currency: null, interval: null, intervalCount: null }
    }
    const price = isObject(value.price) ? value.price : value
    return {
        key: str(value.key),
        name: str(value.name) ?? "Unknown plan",
        priceCents: num(field(price, "amount_cents", "amountCents")),
        currency: str(price.currency),
        interval: str(price.interval),
        intervalCount: num(field(price, "interval_count", "intervalCount")),
    }
}

function wallet(value: unknown): WalletInfo | null {
    if (!isObject(value)) return null
    return {
        balanceCents: nonNegative(field(value, "balance_cents", "balanceCents")) ?? 0,
        spendableCents: nonNegative(field(value, "spendable_cents", "spendableCents")) ?? 0,
        freeCreditCents: nonNegative(field(value, "free_credit_cents", "freeCreditCents")) ?? 0,
        pendingDepositCents: nonNegative(field(value, "pending_deposit_cents", "pendingDepositCents")) ?? 0,
    }
}

function models(value: unknown): readonly ModelUsage[] {
    if (!Array.isArray(value)) return []
    const result: ModelUsage[] = []
    for (const entry of value) {
        if (!isObject(entry)) continue
        const model = str(entry.model) ?? str(entry.id)
        if (model === null) continue
        result.push({
            model,
            inputTokens: nonNegative(entry.input_tokens) ?? nonNegative(entry.inputTokens) ?? 0,
            cachedInputTokens: nonNegative(field(entry, "cached_input_tokens", "cachedInputTokens")) ?? 0,
            outputTokens: nonNegative(entry.output_tokens) ?? nonNegative(entry.outputTokens) ?? 0,
            usageFactorMilli: nonNegative(field(entry, "usage_factor_milli", "usageFactorMilli")) ?? 1000,
            weightedInputTokens: nonNegative(field(entry, "weighted_input_tokens", "weightedInputTokens")) ?? 0,
            weightedOutputTokens: nonNegative(field(entry, "weighted_output_tokens", "weightedOutputTokens")) ?? 0,
        })
    }
    return result
}

function payg(value: unknown): PaygEstimate | null {
    if (!isObject(value)) return null
    return {
        listMicroCents: nonNegative(field(value, "list_micro_cents", "listMicroCents")) ?? 0,
        uncachedMicroCents: nonNegative(field(value, "uncached_micro_cents", "uncachedMicroCents")) ?? 0,
        inputTokens: nonNegative(field(value, "input_tokens", "inputTokens")) ?? 0,
        cachedInputTokens: nonNegative(field(value, "cached_input_tokens", "cachedInputTokens")) ?? 0,
    }
}

export interface ParseOptions {
    /** Snapshot creation time. Defaults to `Date.now()`. */
    readonly now?: number
    readonly thresholds?: { readonly warnPercent: number; readonly criticalPercent: number }
}

/**
 * Normalizes one `GET /v1/billing/subscription` body.
 *
 * Never throws and never trusts the payload: a malformed body yields a typed
 * failure the TUI renders, so a server change cannot take OpenCode down.
 */
export function parseSubscription(body: unknown, options: ParseOptions = {}): ParseResult {
    const now = options.now ?? Date.now()

    if (!isObject(body)) {
        return invalid("Response body is not a JSON object.")
    }
    if (body.error !== undefined && body.subscribed === undefined) {
        return invalid("Response is an API error envelope, not a subscription.")
    }
    if (typeof body.subscribed !== "boolean") {
        return invalid("Response is missing the `subscribed` boolean.")
    }

    const quota = isObject(body.quota) ? body.quota : {}
    const usage = isObject(body.usage) ? body.usage : null
    const subscribed = body.subscribed

    const quotaFigures = {
        inputTokensMonthly: nonNegative(field(quota, "input_tokens_monthly", "inputTokensMonthly")),
        outputTokensMonthly: nonNegative(field(quota, "output_tokens_monthly", "outputTokensMonthly")),
        weeklyInputTokens: nonNegative(field(quota, "weekly_input_tokens", "weeklyInputTokens")),
        weeklyOutputTokens: nonNegative(field(quota, "weekly_output_tokens", "weeklyOutputTokens")),
        maxUsageMicroCents: nonNegative(field(quota, "max_usage_micro_cents", "maxUsageMicroCents")),
        searchesMonthly: nonNegative(field(quota, "searches_monthly", "searchesMonthly")),
    }

    let searchMeter: SearchMeter | null = null
    const searchLimit = quotaFigures.searchesMonthly
    const searchesUsed = usage === null ? null : nonNegative(field(usage, "searches"))
    if (searchLimit !== null && searchLimit > 0) {
        searchMeter = { used: searchesUsed ?? 0, limit: searchLimit }
    }

    const usageFigures =
        usage === null
            ? null
            : {
                  weightedInputTokens: nonNegative(field(usage, "weighted_input_tokens", "weightedInputTokens")),
                  weightedOutputTokens: nonNegative(field(usage, "weighted_output_tokens", "weightedOutputTokens")),
                  weeklyWeightedInputTokens: nonNegative(
                      field(usage, "weekly_weighted_input_tokens", "weeklyWeightedInputTokens"),
                  ),
                  weeklyWeightedOutputTokens: nonNegative(
                      field(usage, "weekly_weighted_output_tokens", "weeklyWeightedOutputTokens"),
                  ),
                  costMicroCents: nonNegative(field(usage, "cost_micro_cents", "costMicroCents")),
                  searches: searchesUsed,
              }

    const snapshot: QuotaSnapshot = buildSnapshot({
        now,
        subscribed,
        status: str(body.status),
        underReview: bool(field(body, "under_review", "underReview"), false),
        cancelAtPeriodEnd: bool(field(body, "cancel_at_period_end", "cancelAtPeriodEnd"), false),
        renewFromBalance: bool(field(body, "renew_from_balance", "renewFromBalance"), false),
        plan: plan(body.plan),
        periodEnd: timestamp(field(body, "current_period_end", "currentPeriodEnd")),
        weekResetsAt: usage === null ? null : timestamp(field(usage, "week_resets_at", "weekResetsAt")),
        quota: quotaFigures,
        usage: usageFigures,
        wallet: wallet(field(body, "balance_payment", "balancePayment")),
        recentPaygCalls24h:
            usage === null ? null : nonNegative(field(usage, "recent_payg_calls_24h", "recentPaygCalls24h")),
        paygEstimate: usage === null ? null : payg(field(usage, "payg_estimate", "paygEstimate")),
        searches: searchMeter,
        byModel: models(usage === null ? undefined : field(usage, "by_model", "byModel")),
        weeklyByModel: models(usage === null ? undefined : field(usage, "weekly_by_model", "weeklyByModel")),
        ...(options.thresholds === undefined ? {} : { thresholds: options.thresholds }),
    })

    return { ok: true, value: snapshot }
}

function invalid(message: string): ParseResult {
    const problem: QuotaFailure = failure("invalid_response", message)
    return { ok: false, failure: problem }
}

/** Exported for tests: every numeric field a caller may want to inspect. */
export const __internal = { field, num, nonNegative, timestamp, models, plan }

export type { Meter }

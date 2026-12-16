import { meterLevel, percentLeft } from "./compute.ts"
import type { Meter, MeterId, ModelUsage, QuotaFailure, QuotaLevel, QuotaSnapshot } from "./types.ts"

const TOKEN_UNITS: readonly { readonly value: number; readonly suffix: string }[] = [
    { value: 1e9, suffix: "B" },
    { value: 1e6, suffix: "M" },
    { value: 1e3, suffix: "K" },
]

/**
 * Shortens a count the way `deeprelay quota --short` does: one decimal,
 * rounded **down** so a display never overstates what is left.
 */
export function shortNumber(value: number): string {
    if (!Number.isFinite(value)) return "?"
    const abs = Math.abs(value)
    for (const unit of TOKEN_UNITS) {
        if (abs >= unit.value) {
            const scaled = Math.floor((abs / unit.value) * 10) / 10
            const shown = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1)
            return `${value < 0 ? "-" : ""}${shown}${unit.suffix}`
        }
    }
    return String(Math.floor(value))
}

/** Money from micro-cents, the precision the server meters usage at. */
export function formatMicroCents(microCents: number | null, digits: number = 2): string {
    if (microCents === null || !Number.isFinite(microCents)) return "?"
    const dollars = microCents / 1e6 / 100
    const rounded = digits === 0 ? Math.floor(dollars) : Math.floor(dollars * 100) / 100
    return `$${rounded.toFixed(digits)}`
}

export function formatCents(cents: number | null): string {
    if (cents === null || !Number.isFinite(cents)) return "?"
    return `$${(Math.floor(cents) / 100).toFixed(2)}`
}

export function formatMeterValue(meter: Meter, value: number | null): string {
    if (value === null) return "?"
    return meter.unit === "microCents" ? formatMicroCents(value) : shortNumber(value)
}

/** Percentage segment for one meter, e.g. `in 76%`. */
export function fraction(meter: Meter): string {
    const percent = percentLeft(meter, 0)
    return percent === null ? "–" : `${percent}%`
}

export function percentOf(meter: Meter, digits: number = 0): string {
    const percent = percentLeft(meter, digits)
    return percent === null ? "unlimited" : `${percent.toFixed(digits)}%`
}

export interface FooterOptions {
    readonly style: "full" | "compact"
    readonly showWallet: boolean
}

/**
 * One-line footer string.
 *
 * `DT` prefixes DeepRelay; every figure is percent of allowance **remaining**.
 * Monthly and weekly pairs are separated so a reader never confuses them.
 */
export function footerText(snapshot: QuotaSnapshot, options: FooterOptions): string {
    if (!snapshot.subscribed) return "DT no plan"
    if (!snapshot.meterAvailable) return "DT meter ?"

    const m = snapshot.meters

    if (options.style === "compact") {
        return `DT ${fraction(m.monthlyInput)}/${fraction(m.monthlyOutput)} · ${fraction(m.weeklyInput)}/${fraction(m.weeklyOutput)}`
    }

    const monthly = `DT in ${fraction(m.monthlyInput)} out ${fraction(m.monthlyOutput)}`
    const weekly = `wk ${fraction(m.weeklyInput)} ${fraction(m.weeklyOutput)}`
    const backstop = m.backstop.percent === null ? "" : ` · cap ${fraction(m.backstop)}`
    const wallet = options.showWallet && snapshot.wallet !== null ? ` · $${formatCents(snapshot.wallet.balanceCents).slice(1)}` : ""
    return `${monthly} · ${weekly}${backstop}${wallet}`
}

const FAILURE_LABEL: Record<QuotaFailure["kind"], string> = {
    missing_key: "DT key missing",
    unauthorized: "DT auth failed",
    forbidden: "DT no billing:read",
    not_found: "DT no subscription",
    rate_limited: "DT rate limited",
    server_error: "DT server error",
    timeout: "DT timeout",
    network: "DT offline",
    invalid_response: "DT bad response",
    unknown: "DT error",
}

export function footerFailureText(failure: QuotaFailure): string {
    return FAILURE_LABEL[failure.kind]
}

export interface FooterSegment {
    readonly text: string
    /** Drives the segment color. `text` levels render as the muted theme color. */
    readonly level: QuotaLevel
}

/**
 * Footer split into independently colored segments, so each meter shows its
 * own green/yellow/red state instead of one color for the whole line.
 */
export function footerSegments(snapshot: QuotaSnapshot, options: FooterOptions): readonly FooterSegment[] {
    if (!snapshot.subscribed) return [{ text: "DT no plan", level: "none" }]
    if (!snapshot.meterAvailable) return [{ text: "DT meter ?", level: "unavailable" }]

    const m = snapshot.meters
    const segments: FooterSegment[] = [{ text: "DT", level: "unknown" }]

    if (options.style === "compact") {
        const pairs: readonly [MeterId, string][] = [
            ["monthlyInput", ""],
            ["monthlyOutput", ""],
            ["weeklyInput", "w"],
            ["weeklyOutput", "w"],
        ]
        let index = 0
        for (const [id, prefix] of pairs) {
            const meter = m[id]
            segments.push({ text: `${prefix}${fraction(meter)}`, level: meterLevel(meter) })
            index += 1
            if (index === 2) segments.push({ text: "·", level: "unknown" })
        }
        return segments
    }

    const groups: readonly { readonly label: string; readonly ids: readonly MeterId[] }[] = [
        { label: "in", ids: ["monthlyInput"] },
        { label: "out", ids: ["monthlyOutput"] },
        { label: "wk", ids: ["weeklyInput", "weeklyOutput"] },
    ]

    for (const group of groups) {
        segments.push({ text: group.label, level: "unknown" })
        for (const id of group.ids) {
            const meter = m[id]
            segments.push({ text: fraction(meter), level: meterLevel(meter) })
        }
    }

    if (m.backstop.percent !== null) {
        segments.push({ text: "cap", level: "unknown" })
        segments.push({ text: fraction(m.backstop), level: meterLevel(m.backstop) })
    }
    if (options.showWallet && snapshot.wallet !== null) {
        segments.push({ text: formatCents(snapshot.wallet.balanceCents), level: "unknown" })
    }
    return segments
}

export function footerFailureSegments(failure: QuotaFailure): readonly FooterSegment[] {
    return [{ text: footerFailureText(failure), level: "critical" }]
}

export function staleMarker(): string {
    return " · stale"
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
}

export function formatTimestamp(epochMs: number | null): string {
    if (epochMs === null) return "unknown"
    return new Date(epochMs).toLocaleString(undefined, DATE_FORMAT)
}

/** Coarse relative time, e.g. `18d 23h`, `4h 5m`, `32s`. */
export function formatRelative(from: number, to: number): string {
    const delta = to - from
    if (!Number.isFinite(delta)) return "unknown"
    if (delta <= 0) return "now"
    const seconds = Math.floor(delta / 1000)
    const days = Math.floor(seconds / 86_400)
    const hours = Math.floor((seconds % 86_400) / 3_600)
    const minutes = Math.floor((seconds % 3_600) / 60)
    if (days > 0) return `${days}d ${hours}h`
    if (hours > 0) return `${hours}h ${minutes}m`
    if (minutes > 0) return `${minutes}m`
    return `${seconds}s`
}

export function formatPlan(snapshot: QuotaSnapshot): string {
    const { plan } = snapshot
    if (snapshot.subscribed) {
        const price =
            plan.priceCents === null
                ? ""
                : ` · ${formatCents(plan.priceCents)}/${plan.interval ?? "period"}`
        return `${plan.name}${price}`
    }
    return `${plan.name} (Base, not subscribed)`
}

export function formatCount(count: number | null): string {
    return count === null ? "?" : String(count)
}

export function formatCacheSaved(snapshot: QuotaSnapshot): string | null {
    const estimate = snapshot.paygEstimate
    if (estimate === null || estimate.uncachedMicroCents <= estimate.listMicroCents) return null
    const saved = estimate.uncachedMicroCents - estimate.listMicroCents
    return formatMicroCents(saved)
}

export function formatFactor(milli: number): string {
    const factor = milli / 1000
    return Number.isInteger(factor) ? `×${factor}` : `×${factor.toFixed(2).replace(/0$/, "")}`
}

/** The heaviest models by weighted input, for the detail view. */
export function topModels(models: readonly ModelUsage[], limit = 3): readonly string[] {
    const total = models.reduce((sum, model) => sum + model.weightedInputTokens + model.weightedOutputTokens, 0)
    if (total <= 0) return []
    return [...models]
        .sort((a, b) => b.weightedInputTokens - a.weightedInputTokens)
        .slice(0, limit)
        .map((model) => {
            const weighted = model.weightedInputTokens + model.weightedOutputTokens
            const share = ((weighted / total) * 100).toFixed(1)
            const name = model.model.replace(/^deeprelay\//, "")
            return `${name} ${share}% ${formatFactor(model.usageFactorMilli)}`
        })
}

export interface ReportOptions {
    /** Injectable clock so reset countdowns are testable. */
    readonly now: number
    readonly stale: boolean
    readonly refreshIntervalMs: number
    readonly timeZone?: string | undefined
}

/**
 * Multi-line plain-text report for `/quota`.
 *
 * Plain text, not ANSI: it is rendered by the host dialog, which owns styling.
 */
export function reportText(snapshot: QuotaSnapshot, options: ReportOptions): string {
    const lines: string[] = []
    const m = snapshot.meters

    lines.push(`${snapshot.plan.name} · ${snapshot.status ?? "unknown"}${snapshot.underReview ? " · under review" : ""}`)
    if (snapshot.subscribed) {
        lines.push(`Plan renews ${formatTimestamp(snapshot.periodEnd)} (in ${formatRelative(options.now, snapshot.periodEnd ?? options.now)})`)
    } else {
        lines.push("No active subscription. The figures below are the Base plan's allowances.")
    }

    lines.push("")
    lines.push("Monthly (weighted tokens)")
    lines.push(meterLine("  input ", m.monthlyInput))
    lines.push(meterLine("  output", m.monthlyOutput))
    lines.push("")
    lines.push("Weekly (weighted tokens)")
    lines.push(meterLine("  input ", m.weeklyInput))
    lines.push(meterLine("  output", m.weeklyOutput))
    const weekReset =
        snapshot.weekResetsAt === null
            ? ""
            : ` · resets ${formatTimestamp(snapshot.weekResetsAt)} (in ${formatRelative(options.now, snapshot.weekResetsAt)})`
    lines.push(`  ${weekReset === "" ? "no weekly reset reported" : weekReset.trim()}`)

    if (m.backstop.percent !== null) {
        lines.push("")
        lines.push("Usage backstop")
        lines.push(meterLine("  cap    ", m.backstop))
    }

    if (snapshot.searches !== null) {
        const { used, limit } = snapshot.searches
        lines.push("")
        lines.push(`Web searches ${used}/${limit} used this month`)
    }

    if (snapshot.wallet !== null) {
        const wallet = snapshot.wallet
        const note =
            wallet.spendableCents === 0 && wallet.pendingDepositCents === 0
                ? " · plan only, no credit fallback"
                : wallet.pendingDepositCents > 0
                  ? ` · $${formatCents(wallet.pendingDepositCents).slice(1)} pending`
                  : ""
        lines.push("")
        lines.push(`Wallet ${formatCents(wallet.balanceCents)}${note}`)
    }

    if (snapshot.recentPaygCalls24h !== null && snapshot.recentPaygCalls24h > 0) {
        lines.push(`Pay-as-you-go calls in the last 24h: ${snapshot.recentPaygCalls24h}`)
    }

    const models = topModels(snapshot.byModel)
    if (models.length > 0) {
        lines.push("")
        lines.push(`Top models by weighted usage: ${models.join(" · ")}`)
    }

    const saved = formatCacheSaved(snapshot)
    if (saved !== null && snapshot.paygEstimate !== null) {
        const estimate = snapshot.paygEstimate
        // `cached_input_tokens` is a subset of `input_tokens`, not a sibling.
        const share =
            estimate.inputTokens > 0
                ? Math.round((estimate.cachedInputTokens / estimate.inputTokens) * 100)
                : null
        lines.push(
            `Cache ${share === null ? "" : `${share}% of input · `}saved ${saved} vs uncached (list ${formatMicroCents(estimate.listMicroCents)})`,
        )
    }

    if (snapshot.cancelAtPeriodEnd) {
        lines.push("")
        lines.push("Cancels at period end: coverage continues until then.")
    }
    if (snapshot.renewFromBalance) {
        lines.push("Renews from wallet balance.")
    }

    lines.push("")
    const refresh = `Auto-refresh every ${Math.round(options.refreshIntervalMs / 1000)}s`
    const stale = options.stale ? " · showing cached data" : ""
    const age = options.now - snapshot.fetchedAt
    const updated = age < 5_000 ? "just now" : `${formatRelative(snapshot.fetchedAt, options.now)} ago`
    lines.push(`${refresh}${stale} · updated ${updated}`)
    lines.push("Run /quota refresh to fetch now.")

    return lines.join("\n")
}

function meterLine(label: string, meter: Meter): string {
    const remaining = formatMeterValue(meter, meter.remaining)
    const limit = formatMeterValue(meter, meter.limit)
    const percent = percentOf(meter, 1)
    return `${label} ${remaining} left of ${limit}  ${percent}`
}

/** Human-readable explanation for a failure, shown by `/quota`. */
export function failureText(failure: QuotaFailure): string {
    const lines: string[] = [failure.message]
    if (failure.requestId !== undefined) lines.push(`Request id: ${failure.requestId} (quote it to DeepRelay support)`)
    switch (failure.kind) {
        case "missing_key":
            lines.push("")
            lines.push("Set it in the environment OpenCode starts from:")
            lines.push("  export DEEPRELAY_API_KEY=deeprelay_live_...")
            lines.push("Then restart OpenCode so the TUI plugin sees it.")
            break
        case "unauthorized":
            lines.push("Mint a new key in the DeepRelay dashboard, or run `deeprelay login`.")
            break
        case "forbidden":
            lines.push("Use a standard or full_access key: a custom key without billing:read cannot read quota.")
            break
        case "not_found":
            lines.push("The key is valid but this organization has no subscription record.")
            break
        case "rate_limited":
            lines.push("The plugin backs off automatically; no action is needed.")
            break
        case "timeout":
        case "network":
        case "server_error":
            lines.push("The last good snapshot is kept on screen while this is retried.")
            break
        case "invalid_response":
            lines.push("The API answered in an unexpected shape. /quota json shows what was parsed.")
            break
        default:
            break
    }
    return lines.join("\n")
}

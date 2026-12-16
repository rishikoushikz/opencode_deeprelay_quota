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

/** Money with the cents dropped when they are zero, keeping columns narrow. */
export function formatMicroCentsCompact(microCents: number | null): string {
    const full = formatMicroCents(microCents)
    return full.endsWith(".00") ? full.slice(0, -3) : full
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
    const cap = visibleCap(m.backstop)

    if (options.style === "compact") {
        const base = `DT ${fraction(m.monthlyInput)} ${fraction(m.monthlyOutput)} · ${fraction(m.weeklyInput)} ${fraction(m.weeklyOutput)}`
        return `${base}${cap === null ? "" : ` · cap ${fraction(cap)}`}`
    }

    const monthly = `DT in ${fraction(m.monthlyInput)} ${fraction(m.monthlyOutput)}`
    const weekly = `wk ${fraction(m.weeklyInput)} ${fraction(m.weeklyOutput)}`
    const backstop = cap === null ? "" : ` · cap ${fraction(cap)}`
    const wallet = options.showWallet && snapshot.wallet !== null ? ` · ${formatCents(snapshot.wallet.balanceCents)}` : ""
    return `${monthly} · ${weekly}${backstop}${wallet}`
}

/**
 * The usage backstop only earns footer space once it is the thing running out.
 * While it is green every token meter runs out first, so showing it is noise.
 */
function visibleCap(meter: Meter): Meter | null {
    if (meter.percent === null) return null
    return meterLevel(meter) === "ok" ? null : meter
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
 *
 * Spacing is part of the segment text (`"DT in "`, `" · "`), so the caller can
 * lay the segments out with no `gap` and keep the columns exact.
 */
export function footerSegments(snapshot: QuotaSnapshot, options: FooterOptions): readonly FooterSegment[] {
    if (!snapshot.subscribed) return [{ text: "DT no plan", level: "none" }]
    if (!snapshot.meterAvailable) return [{ text: "DT meter ?", level: "unavailable" }]

    const m = snapshot.meters
    const segments: FooterSegment[] = [{ text: "DT ", level: "unknown" }]

    const pair = (label: string, first: MeterId, second: MeterId) => {
        segments.push({ text: label, level: "unknown" })
        segments.push({ text: fraction(m[first]), level: meterLevel(m[first]) })
        segments.push({ text: " ", level: "unknown" })
        segments.push({ text: fraction(m[second]), level: meterLevel(m[second]) })
    }

    if (options.style === "compact") {
        pair("", "monthlyInput", "monthlyOutput")
    } else {
        pair("in ", "monthlyInput", "monthlyOutput")
    }

    segments.push({ text: " · ", level: "unknown" })
    pair("wk ", "weeklyInput", "weeklyOutput")

    const cap = visibleCap(m.backstop)
    if (cap !== null) {
        segments.push({ text: " · cap ", level: "unknown" })
        segments.push({ text: fraction(cap), level: meterLevel(cap) })
    }
    if (options.showWallet && snapshot.wallet !== null) {
        segments.push({ text: ` · ${formatCents(snapshot.wallet.balanceCents)}`, level: "unknown" })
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

// ---------------------------------------------------------------------------
// Detail view: bars, fixed columns, and one structured overview.
// Kept out of the JSX so layout maths is unit-testable without a renderer.
// ---------------------------------------------------------------------------

const BAR_FULL = "█"
const BAR_EMPTY = "░"

/** Filled cells represent the allowance left. 99% is not a full bar. */
export function barSegments(percent: number | null, width = 14): { readonly filled: string; readonly empty: string } {
    if (percent === null) return { filled: "", empty: BAR_EMPTY.repeat(width) }
    const clamped = Math.max(0, Math.min(100, percent))
    const cells =
        clamped >= 100 ? width : Math.max(clamped > 0 ? 1 : 0, Math.floor((clamped / 100) * width))
    return { filled: BAR_FULL.repeat(cells), empty: BAR_EMPTY.repeat(width - cells) }
}

export interface MeterRow {
    readonly id: MeterId
    readonly label: string
    readonly filled: string
    readonly empty: string
    /** `remaining / limit`, already shortened. */
    readonly value: string
    readonly percent: string
    readonly level: QuotaLevel
}

export function meterRow(id: MeterId, meter: Meter, label: string, width = 14): MeterRow {
    const { filled, empty } = barSegments(meter.percent, width)
    const left = formatMeterValue(meter, meter.remaining)
    // A whole-dollar cap reads better without `.00`, and the value column is fixed width.
    const limit = meter.unit === "microCents" ? formatMicroCentsCompact(meter.limit) : formatMeterValue(meter, meter.limit)
    const percent = percentLeft(meter, 0)
    return {
        id,
        label,
        filled,
        empty,
        value: meter.limit === null ? `${left} left` : `${left} / ${limit}`,
        percent: percent === null ? "unlimited" : `${percent.toFixed(0)}%`,
        level: meterLevel(meter),
    }
}

export function alignRight(value: string, width: number): string {
    return value.length >= width ? value : " ".repeat(width - value.length) + value
}

export function alignLeft(value: string, width: number): string {
    return value.length >= width ? value : value + " ".repeat(width - value.length)
}

export interface QuotaOverview {
    readonly plan: string
    readonly renews: string
    readonly monthly: readonly MeterRow[]
    readonly weekly: readonly MeterRow[]
    readonly weeklyReset: string | null
    readonly cap: MeterRow | null
    readonly searches: string | null
    readonly wallet: string | null
    readonly models: readonly string[]
    readonly cache: string | null
    readonly stamp: string
    readonly notices: readonly string[]
}

/** One structured view for the dialog, so the JSX stays a dumb renderer. */
export function overview(snapshot: QuotaSnapshot, now: number, stale: boolean): QuotaOverview {
    const m = snapshot.meters

    const notices: string[] = []
    if (snapshot.underReview) notices.push("Plan is under review; plan coverage is paused.")
    if (snapshot.cancelAtPeriodEnd) notices.push("Cancels at period end; coverage continues until then.")
    if (snapshot.renewFromBalance) notices.push("Renews from wallet balance.")
    if ((snapshot.recentPaygCalls24h ?? 0) > 0) {
        notices.push(`${snapshot.recentPaygCalls24h} call(s) billed to your wallet in the last 24h.`)
    }

    const age = now - snapshot.fetchedAt
    const stamp = `${age < 5_000 ? "just now" : `${formatRelative(snapshot.fetchedAt, now)} ago`}${stale ? " · cached" : ""}`

    const price =
        snapshot.plan.priceCents === null
            ? ""
            : ` · ${formatCents(snapshot.plan.priceCents)}/${snapshot.plan.interval ?? "period"}`

    const wallet = snapshot.wallet
    const walletText =
        wallet === null
            ? null
            : `${formatCents(wallet.balanceCents)}${
                  wallet.spendableCents === 0 && wallet.pendingDepositCents === 0
                      ? " · plan only, no credit fallback"
                      : wallet.pendingDepositCents > 0
                        ? ` · ${formatCents(wallet.pendingDepositCents)} pending`
                        : ""
              }`

    return {
        plan: `${snapshot.plan.name}${price} · ${snapshot.status ?? "unknown"}`,
        renews:
            snapshot.periodEnd === null
                ? "No billing period reported"
                : `Renews ${formatTimestamp(snapshot.periodEnd)} · in ${formatRelative(now, snapshot.periodEnd)}`,
        monthly: [
            meterRow("monthlyInput", m.monthlyInput, "in"),
            meterRow("monthlyOutput", m.monthlyOutput, "out"),
        ],
        weekly: [
            meterRow("weeklyInput", m.weeklyInput, "in"),
            meterRow("weeklyOutput", m.weeklyOutput, "out"),
        ],
        weeklyReset:
            snapshot.weekResetsAt === null
                ? null
                : `resets ${formatTimestamp(snapshot.weekResetsAt)} · in ${formatRelative(now, snapshot.weekResetsAt)}`,
        cap: m.backstop.percent === null ? null : meterRow("backstop", m.backstop, "cap"),
        searches:
            snapshot.searches === null ? null : `${snapshot.searches.used} / ${snapshot.searches.limit} used this month`,
        wallet: walletText,
        models: topModels(snapshot.byModel, 3),
        cache: formatCacheSaved(snapshot),
        stamp,
        notices,
    }
}

// ---------------------------------------------------------------------------
// Desktop inspector view.
//
// The same numbers as the terminal report, arranged for the app's right-hand
// panel: two-column grids that mirror the Context tab, and per-stat levels so
// each bar can carry its own status color.
// ---------------------------------------------------------------------------

export interface InspectorStat {
    readonly label: string
    readonly percent: number | null
    readonly percentText: string
    readonly value: string
    readonly level: QuotaLevel
}

export interface InspectorExtra {
    readonly label: string
    readonly value: string
    /** A percentage reading, shown bold before the value, like a meter without a bar. */
    readonly percentText?: string
}

export interface InspectorModelRow {
    readonly name: string
    readonly factor: string
    readonly share: string
}

export interface InspectorView {
    readonly planName: string
    readonly status: string
    readonly active: boolean
    readonly renews: string
    readonly renewsIn: string
    readonly monthly: readonly InspectorStat[]
    readonly weekly: readonly InspectorStat[]
    readonly weeklyReset: string | null
    readonly extras: readonly InspectorExtra[]
    readonly models: readonly InspectorModelRow[]
    readonly stale: boolean
    readonly stamp: string
}

/** A meter under this percent is the one thing the panel colors. */
export const INSPECTOR_TONE_PERCENT = 15

function inspectorTone(percent: number | null): QuotaLevel {
    if (percent === null) return "unknown"
    if (percent < INSPECTOR_TONE_PERCENT) return "critical"
    return "ok"
}

function inspectorStat(label: string, meter: Meter): InspectorStat {
    const percent = percentLeft(meter, 0)
    const left = formatMeterValue(meter, meter.remaining)
    const limit =
        meter.unit === "microCents" ? formatMicroCentsCompact(meter.limit) : formatMeterValue(meter, meter.limit)
    return {
        label,
        percent,
        percentText: percent === null ? "unlimited" : `${percent.toFixed(0)}%`,
        value: meter.limit === null ? `${left} left` : `${left} / ${limit}`,
        // Neutral until 15%, then red: an alarm on a healthy meter is noise.
        level: inspectorTone(percent),
    }
}

/** `1.75×`, `12×`: the multiplier as a factor of the share beside it. */
export function factorTag(milli: number): string {
    const factor = milli / 1000
    return `${Number.isInteger(factor) ? String(factor) : String(Number(factor.toFixed(2)))}×`
}

export function modelRows(models: readonly ModelUsage[], limit = 3): readonly InspectorModelRow[] {
    const total = models.reduce((sum, model) => sum + model.weightedInputTokens + model.weightedOutputTokens, 0)
    if (total <= 0) return []
    return [...models]
        .sort((a, b) => b.weightedInputTokens - a.weightedInputTokens)
        .slice(0, limit)
        .map((model) => ({
            name: model.model.replace(/^deeprelay\//, ""),
            factor: factorTag(model.usageFactorMilli),
            share: `${(((model.weightedInputTokens + model.weightedOutputTokens) / total) * 100).toFixed(1)}%`,
        }))
}

/** Structured view the desktop inspector renders. */
export function inspector(snapshot: QuotaSnapshot, now: number, stale: boolean): InspectorView {
    const m = snapshot.meters
    const price =
        snapshot.plan.priceCents === null
            ? ""
            : ` · ${formatCents(snapshot.plan.priceCents)}/${snapshot.plan.interval ?? "period"}`

    const extras: InspectorExtra[] = []
    if (m.backstop.percent !== null) {
        // Shaped like a meter, but with no bar: it is a ceiling on spend, not a
        // share of an allowance, and the weekly line already reads this way.
        const cap = inspectorStat("cap", m.backstop)
        extras.push({ label: "Backstop cap", value: cap.value, percentText: cap.percentText })
    }
    if (snapshot.searches !== null) {
        extras.push({ label: "Search", value: `${snapshot.searches.used} / ${snapshot.searches.limit}` })
    }
    if (snapshot.wallet !== null) {
        const wallet = snapshot.wallet
        extras.push({
            label: "Wallet",
            value: `${formatCents(wallet.balanceCents)}${wallet.spendableCents === 0 ? " · Plan only" : ""}`,
        })
    }
    const saved = formatCacheSaved(snapshot)
    if (saved !== null) extras.push({ label: "Cache saved", value: saved })

    const age = now - snapshot.fetchedAt

    return {
        planName: `${snapshot.plan.name}${price}`,
        status: snapshot.status ?? "unknown",
        active: snapshot.subscribed && snapshot.status === "active",
        renews: formatTimestamp(snapshot.periodEnd),
        renewsIn: snapshot.periodEnd === null ? "" : `in ${formatRelative(now, snapshot.periodEnd)}`,
        monthly: [inspectorStat("Input", m.monthlyInput), inspectorStat("Output", m.monthlyOutput)],
        weekly: [inspectorStat("Input", m.weeklyInput), inspectorStat("Output", m.weeklyOutput)],
        weeklyReset:
            snapshot.weekResetsAt === null
                ? null
                : `Resets ${formatTimestamp(snapshot.weekResetsAt)} · in ${formatRelative(now, snapshot.weekResetsAt)}`,
        extras,
        models: modelRows(snapshot.byModel),
        stale,
        stamp: age < 5_000 ? "just now" : `${formatRelative(snapshot.fetchedAt, now)} ago`,
    }
}

// ---------------------------------------------------------------------------
// Terminal dialog layout.
//
// The terminal cannot style a table, so alignment has to be computed. Every
// row is padded to a fixed column so labels, bars, values and percentages line
// up across sections. Widths are derived from the data, so a wider limit only
// widens that column for every row at once.
// ---------------------------------------------------------------------------

/** Thin bars: a smooth block per filled cell, a light line per empty one. */
export const BAR_CELL_FULL = "━"
export const BAR_CELL_EMPTY = "─"

export interface TuiMeterRow {
    readonly label: string
    /** The filled part of the bar: quota remaining. */
    readonly filled: string
    /** The empty part of the bar: quota used. */
    readonly empty: string
    readonly value: string
    readonly percent: string
    readonly level: QuotaLevel
}

export interface TuiModelRow {
    readonly name: string
    readonly factor: string
    readonly share: string
}

export interface TuiLayout {
    readonly title: string
    readonly plan: string
    readonly price: string
    /** Only when the subscription is active. */
    readonly status: string | null
    readonly renews: string
    readonly monthly: readonly TuiMeterRow[]
    readonly weekly: readonly TuiMeterRow[]
    readonly weeklyReset: string | null
    readonly cap: TuiMeterRow | null
    readonly searches: string | null
    readonly wallet: string | null
    readonly models: readonly TuiModelRow[]
    readonly cache: string | null
    readonly stamp: string
    readonly hints: string
    readonly notices: readonly string[]
}

/** Filled cells represent the allowance left, so a healthy bar reads as full. */
export function tuiBar(percent: number | null, width = 12): { readonly filled: string; readonly empty: string } {
    if (percent === null) return { filled: "", empty: BAR_CELL_EMPTY.repeat(width) }
    const clamped = Math.max(0, Math.min(100, percent))
    const cells = clamped >= 100 ? width : Math.max(clamped > 0 ? 1 : 0, Math.floor((clamped / 100) * width))
    return { filled: BAR_CELL_FULL.repeat(cells), empty: BAR_CELL_EMPTY.repeat(width - cells) }
}

function tuiRow(id: MeterId, meter: Meter, label: string, barWidth: number): TuiMeterRow {
    const row = meterRow(id, meter, label)
    const bar = tuiBar(meter.percent, barWidth)
    return {
        label,
        filled: bar.filled,
        empty: bar.empty,
        value: row.value,
        percent: row.percent,
        level: row.level,
    }
}

/** The widths every row shares, computed once from the widest value. */
export interface TuiColumns {
    readonly label: number
    readonly bar: number
    readonly value: number
    readonly percent: number
}

export function tuiColumns(layout: Omit<TuiLayout, "stamp" | "hints">): TuiColumns {
    const rows = [...layout.monthly, ...layout.weekly, ...(layout.cap === null ? [] : [layout.cap])]
    return {
        // Wide enough for "cap" and "out" alike, so bars share one start column.
        label: Math.max(3, ...rows.map((row) => row.label.length)),
        bar: Math.max(1, ...rows.map((row) => row.filled.length + row.empty.length)),
        value: Math.max(0, ...rows.map((row) => row.value.length)),
        percent: Math.max(0, ...rows.map((row) => row.percent.length)),
    }
}

/** `Quota & Usage`, the dialog heading. */
export const TUI_TITLE = "Quota & Usage"

export interface TuiLayoutOptions {
    /** Cells for the bar. The dialog sizes this from the terminal width. */
    readonly barWidth?: number
}

export function tuiLayout(
    snapshot: QuotaSnapshot,
    now: number,
    stale: boolean,
    options: TuiLayoutOptions = {},
): TuiLayout {
    const m = snapshot.meters
    const barWidth = Math.max(8, Math.min(60, options.barWidth ?? 12))

    const price =
        snapshot.plan.priceCents === null
            ? ""
            : `${formatCents(snapshot.plan.priceCents)}/${snapshot.plan.interval ?? "period"}`

    const cap = m.backstop.percent === null ? null : tuiRow("backstop", m.backstop, "cap", barWidth)

    const age = now - snapshot.fetchedAt
    const stamp = age < 5_000 ? "updated just now" : `updated ${formatRelative(snapshot.fetchedAt, now)} ago`

    return {
        title: TUI_TITLE,
        plan: snapshot.plan.name,
        price,
        status: snapshot.subscribed && snapshot.status === "active" ? snapshot.status : null,
        renews:
            snapshot.periodEnd === null
                ? "No billing period reported"
                : `Renews ${formatTimestamp(snapshot.periodEnd)} · in ${formatRelative(now, snapshot.periodEnd)}`,
        monthly: [
            tuiRow("monthlyInput", m.monthlyInput, "in", barWidth),
            tuiRow("monthlyOutput", m.monthlyOutput, "out", barWidth),
        ],
        weekly: [
            tuiRow("weeklyInput", m.weeklyInput, "in", barWidth),
            tuiRow("weeklyOutput", m.weeklyOutput, "out", barWidth),
        ],
        weeklyReset:
            snapshot.weekResetsAt === null
                ? null
                : `Resets ${formatTimestamp(snapshot.weekResetsAt)} · in ${formatRelative(now, snapshot.weekResetsAt)}`,
        cap,
        searches: snapshot.searches === null ? null : `${snapshot.searches.used} / ${snapshot.searches.limit}`,
        wallet:
            snapshot.wallet === null
                ? null
                : `${formatCents(snapshot.wallet.balanceCents)}${snapshot.wallet.spendableCents === 0 ? " · plan only" : ""}`,
        models: modelRows(snapshot.byModel, 3).map((row) => ({
            name: row.name,
            factor: row.factor,
            share: row.share,
        })),
        cache: formatCacheSaved(snapshot),
        stamp: stale ? `${stamp} · cached` : stamp,
        hints: "/quota refresh · esc to close",
        notices: [
            ...(snapshot.underReview ? ["Plan is under review; coverage is paused."] : []),
            ...(snapshot.cancelAtPeriodEnd ? ["Cancels at period end; coverage continues until then."] : []),
            ...(snapshot.renewFromBalance ? ["Renews from wallet balance."] : []),
            ...((snapshot.recentPaygCalls24h ?? 0) > 0
                ? [`${snapshot.recentPaygCalls24h} call(s) billed to your wallet in the last 24h.`]
                : []),
        ],
    }
}

/** One aligned meter row as plain text, for tests and for terminal fallbacks. */
export function tuiRowText(row: TuiMeterRow, columns: TuiColumns): string {
    return [
        alignLeft(row.label, columns.label),
        alignLeft(row.filled + row.empty, columns.bar),
        alignRight(row.value, columns.value),
        alignRight(row.percent, columns.percent),
    ].join("  ")
}

/**
 * Width the meter row spends on everything except the bar: the label and
 * value columns, the percentage, and the four gaps between them.
 */
export function layoutFixedWidth(layout: Omit<TuiLayout, "stamp" | "hints">): number {
    const rows = [...layout.monthly, ...layout.weekly, ...(layout.cap === null ? [] : [layout.cap])]
    const label = Math.max(3, ...rows.map((row) => row.label.length))
    const value = Math.max(0, ...rows.map((row) => row.value.length))
    const percent = Math.max(0, ...rows.map((row) => row.percent.length))
    // Four columns, so the row spends three gaps between them.
    return label + value + percent + 3
}

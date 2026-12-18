"use strict"

/**
 * Formatting for the desktop panel.
 *
 * Plain CommonJS: the Psychoscript window half has no build step and loads only
 * `.js` files from the plugin folder. This mirrors the desktop-facing part of
 * `src/core/format.ts` (the canonical source shared with the TUI), so the
 * panel and the terminal always show the same words and numbers.
 * `test/gui-format.test.ts` checks the two implementations agree.
 */

const TOKEN_UNITS = [
    { value: 1e9, suffix: "B" },
    { value: 1e6, suffix: "M" },
    { value: 1e3, suffix: "K" },
]

/** Shortens a count the way `deeprelay quota --short` does: rounded down. */
function shortNumber(value) {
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
function formatMicroCents(microCents, digits = 2) {
    if (microCents === null || !Number.isFinite(microCents)) return "?"
    const dollars = microCents / 1e6 / 100
    const rounded = digits === 0 ? Math.floor(dollars) : Math.floor(dollars * 100) / 100
    return `$${rounded.toFixed(digits)}`
}

/** Money with the cents dropped when they are zero, keeping columns narrow. */
function formatMicroCentsCompact(microCents) {
    const full = formatMicroCents(microCents)
    return full.endsWith(".00") ? full.slice(0, -3) : full
}

function formatCents(cents) {
    if (cents === null || !Number.isFinite(cents)) return "?"
    return `$${(Math.floor(cents) / 100).toFixed(2)}`
}

function formatMeterValue(meter, value) {
    if (value === null) return "?"
    return meter.unit === "microCents" ? formatMicroCents(value) : shortNumber(value)
}

/** Mirrors `percentLeft` in `src/core/compute.ts`. */
function percentLeft(meter, digits = 0) {
    if (meter.percent === null) return null
    const factor = 10 ** digits
    return Math.floor(meter.percent * factor) / factor
}

/** @type {Intl.DateTimeFormatOptions} */
const DATE_FORMAT = {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
}

function formatTimestamp(epochMs) {
    if (epochMs === null) return "unknown"
    return new Date(epochMs).toLocaleString(undefined, DATE_FORMAT)
}

/** Coarse relative time, e.g. `18d 23h`, `4h 5m`, `32s`. */
function formatRelative(from, to) {
    const delta = to - from
    if (!Number.isFinite(delta)) return "unknown"
    if (delta <= 0) return "now"
    const seconds = Math.floor(delta / 1000)
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return `${days}d ${hours}h`
    if (hours > 0) return `${hours}h ${minutes}m`
    if (minutes > 0) return `${minutes}m`
    return `${seconds}s`
}

function formatCacheSaved(snapshot) {
    const estimate = snapshot.paygEstimate
    if (estimate === null || estimate.uncachedMicroCents <= estimate.listMicroCents) return null
    const saved = estimate.uncachedMicroCents - estimate.listMicroCents
    return formatMicroCents(saved)
}

/** Human-readable explanation for a failure, shown by `/quota`. */
function failureText(failure) {
    const lines = [failure.message]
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

/** A meter under this percent is the one thing the panel colors. */
const INSPECTOR_TONE_PERCENT = 15

function inspectorTone(percent) {
    if (percent === null) return "unknown"
    if (percent < INSPECTOR_TONE_PERCENT) return "critical"
    return "ok"
}

function inspectorStat(label, meter) {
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
function factorTag(milli) {
    const factor = milli / 1000
    return `${Number.isInteger(factor) ? String(factor) : String(Number(factor.toFixed(2)))}×`
}

function modelRows(models, limit = 3) {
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

/** Structured view the desktop inspector renders. Mirrors `inspector()` in `src/core/format.ts`. */
function inspector(snapshot, now, stale) {
    const m = snapshot.meters
    const price =
        snapshot.plan.priceCents === null
            ? ""
            : ` · ${formatCents(snapshot.plan.priceCents)}/${snapshot.plan.interval ?? "period"}`
    const extras = []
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
        stamp: age < 5000 ? "just now" : `${formatRelative(snapshot.fetchedAt, now)} ago`,
    }
}

/** The thickest meter reading for the header ring: monthly input remaining, when known. */
function headerPercent(snapshot) {
    if (snapshot === null || !snapshot.subscribed || !snapshot.meterAvailable) return null
    const levels = snapshot.overall
    if (levels === "none" || levels === "unavailable") return null
    const percent = snapshot.meters.monthlyInput.percent
    return percent === null ? null : Math.max(0, Math.min(100, percent))
}

module.exports = {
    shortNumber,
    formatMicroCents,
    formatMicroCentsCompact,
    formatCents,
    formatMeterValue,
    percentLeft,
    formatTimestamp,
    formatRelative,
    formatCacheSaved,
    failureText,
    INSPECTOR_TONE_PERCENT,
    inspectorTone,
    inspectorStat,
    factorTag,
    modelRows,
    inspector,
    headerPercent,
}

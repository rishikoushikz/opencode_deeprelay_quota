import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { buildMeter } from "../src/core/compute.ts"
import {
    alignLeft,
    alignRight,
    barSegments,
    factorTag,
    failureText,
    footerFailureSegments,
    footerSegments,
    footerText,
    formatCents,
    INSPECTOR_TONE_PERCENT,
    inspector,
    meterRow,
    overview,
    formatFactor,
    formatMicroCents,
    formatRelative,
    formatTimestamp,
    percentOf,
    reportText,
    tuiBar,
    tuiColumns,
    tuiLayout,
    tuiRowText,
    shortNumber,
    topModels,
} from "../src/core/format.ts"
import { parseSubscription } from "../src/core/parse.ts"
import type { QuotaSnapshot } from "../src/core/types.ts"

const NOW = Date.parse("2026-12-16T05:17:22Z")

function snapshot(name = "plus-active.json"): QuotaSnapshot {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8"),
    ) as unknown
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) throw new Error("unreachable")
    return result.value
}

test("shortNumber shortens and rounds down", () => {
    assert.equal(shortNumber(2_500_000_000), "2.5B")
    assert.equal(shortNumber(1_903_964_601), "1.9B")
    assert.equal(shortNumber(498_592_280), "498.5M")
    assert.equal(shortNumber(61_518_403), "61.5M")
    assert.equal(shortNumber(999), "999")
    assert.equal(shortNumber(1500), "1.5K")
    // Never rounds up, so a display cannot overstate what is left.
    assert.equal(shortNumber(1_999_999_999), "1.9B")
})

test("money formats from micro-cents", () => {
    assert.equal(formatMicroCents(50_000_000_000), "$500.00")
    assert.equal(formatMicroCents(49_535_202_167), "$495.35")
    assert.equal(formatMicroCents(464_797_833), "$4.64")
    assert.equal(formatMicroCents(null), "?")
    assert.equal(formatCents(0), "$0.00")
    assert.equal(formatCents(499), "$4.99")
})

test("footer shows remaining percentages for every meter", () => {
    const value = snapshot()
    const text = footerText(value, { style: "full", showWallet: false })

    // The cap is green on this account, so it is suppressed as noise.
    assert.equal(text, "DT in 76% 98% · wk 79% 98%")
})

test("the cap appears in the footer only once it becomes the risk", () => {
    const body = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as { usage: { cost_micro_cents: number } }
    body.usage.cost_micro_cents = 45_000_000_000 // $450 of a $500 cap spent -> 10% left
    const result = parseSubscription(body, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    assert.equal(footerText(result.value, { style: "full", showWallet: false }), "DT in 76% 98% · wk 79% 98% · cap 10%")
})

test("compact footer fits a narrow terminal", () => {
    const text = footerText(snapshot(), { style: "compact", showWallet: false })
    assert.equal(text, "DT 76% 98% · 79% 98%")
})

test("wallet can be shown in the footer on request", () => {
    const text = footerText(snapshot(), { style: "full", showWallet: true })
    assert.match(text, /\$0\.00$/)
})

test("footer segments color each meter separately", () => {
    const segments = footerSegments(snapshot(), { style: "full", showWallet: false })
    const meters = segments.filter((segment) => /^\d+%$/.test(segment.text))

    assert.equal(meters.length, 4, "four token meters; the cap is suppressed")
    assert.ok(meters.every((segment) => segment.level === "ok"))
    assert.equal(segments[0]?.level, "unknown", "the DT label is neutral")
    // Spacing lives in the segments so the caller renders with no gap.
    assert.equal(segments[0]?.text, "DT ")
    assert.ok(segments.some((segment) => segment.text === " · "))
})

test("footer degrades for no-plan and unreadable-meter states", () => {
    assert.equal(footerText(snapshot("base-not-subscribed.json"), { style: "full", showWallet: false }), "DT no plan")

    const body = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8")) as Record<string, unknown>
    delete body.usage
    const result = parseSubscription(body, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(footerText(result.value, { style: "full", showWallet: false }), "DT meter ?")
})

test("failure labels are short enough for a footer", () => {
    for (const kind of ["missing_key", "unauthorized", "forbidden", "network", "timeout", "server_error"] as const) {
        const segments = footerFailureSegments({ kind, message: "whatever" })
        assert.equal(segments.length, 1)
        assert.equal(segments[0]?.level, "critical")
        assert.ok((segments[0]?.text.length ?? 0) <= 20)
    }
    assert.equal(footerFailureSegments({ kind: "missing_key", message: "" })[0]?.text, "DT key missing")
})

test("percentOf renders one decimal in the report", () => {
    assert.equal(percentOf(buildMeter("monthlyInput", 1000, 250, "tokens"), 1), "75.0%")
    assert.equal(percentOf(buildMeter("monthlyInput", 0, 250, "tokens"), 1), "unlimited")
})

test("relative time reads naturally", () => {
    const base = NOW
    assert.equal(formatRelative(base, base + 18 * 86_400_000 + 23 * 3_600_000), "18d 23h")
    assert.equal(formatRelative(base, base + 4 * 3_600_000 + 5 * 60_000), "4h 5m")
    assert.equal(formatRelative(base, base + 32_000), "32s")
    assert.equal(formatRelative(base, base - 5_000), "now")
})

test("timestamps are locale-formatted, not raw ISO", () => {
    const formatted = formatTimestamp(Date.parse("2027-01-04T10:15:33Z"))
    assert.match(formatted, /2027/)
    assert.equal(formatTimestamp(null), "unknown")
})

test("model factors and shares", () => {
    assert.equal(formatFactor(1000), "×1")
    assert.equal(formatFactor(12000), "×12")
    assert.equal(formatFactor(1750), "×1.75")
    assert.equal(formatFactor(30000), "×30")

    const top = topModels(snapshot().byModel)
    assert.equal(top.length, 3)
    assert.match(top[0] ?? "", /^deepseek-v4\.1-flash 8[0-9](\.\d)?% ×1$/)
    assert.match(top[1] ?? "", /^glm-5\.4 [0-9.]+% ×12$/)
})

test("the report includes every requested field", () => {
    const report = reportText(snapshot(), {
        now: NOW,
        stale: false,
        refreshIntervalMs: 60_000,
    })

    assert.match(report, /Plus · active/)
    assert.match(report, /Plan renews/)
    assert.match(report, /Monthly \(weighted tokens\)/)
    assert.match(report, /input\s+1\.9B left of 2\.5B\s+76\.1%/)
    assert.match(report, /output\s+245\.7M left of 250M\s+98\.2%/)
    assert.match(report, /Weekly \(weighted tokens\)/)
    assert.match(report, /input\s+498\.5M left of 625M\s+79\.7%/)
    assert.match(report, /output\s+61\.5M left of 62\.5M\s+98\.4%/)
    assert.match(report, /resets/)
    assert.match(report, /Usage backstop/)
    assert.match(report, /cap\s+\$495\.35 left of \$500\.00\s+99\.0%/)
    assert.match(report, /Web searches 0\/500/)
    assert.match(report, /Wallet \$0\.00 · plan only, no credit fallback/)
    assert.match(report, /Top models by weighted usage/)
    // cached_input_tokens is a subset of input_tokens: 521.1M / 537.1M = 97%.
    assert.match(report, /Cache 97% of input · saved \$35\.33/)
    assert.match(report, /updated just now/)
    assert.match(report, /Auto-refresh every 60s/)
    assert.doesNotMatch(report, /Pay-as-you-go calls/, "zero PAYG calls stay quiet")
})

test("the report flags stale data", () => {
    const report = reportText(snapshot(), { now: NOW, stale: true, refreshIntervalMs: 60_000 })
    assert.match(report, /showing cached data/)
})

test("failure text explains the fix", () => {
    assert.match(failureText({ kind: "missing_key", message: "DEEPRELAY_API_KEY is not set." }), /export DEEPRELAY_API_KEY/)
    assert.match(failureText({ kind: "forbidden", message: "nope" }), /billing:read/)
    assert.match(failureText({ kind: "unknown", message: "odd", requestId: "req_1" }), /Request id: req_1/)
})

test("bars fill from the allowance left and never overstate", () => {
    const zero = barSegments(0, 10)
    assert.equal(zero.filled, "")
    assert.equal(zero.empty, "░".repeat(10))

    const tiny = barSegments(1, 10)
    assert.equal(tiny.filled.length, 1, "any allowance left shows at least one cell")

    const fifty = barSegments(50, 10)
    assert.equal(fifty.filled.length, 5)
    assert.equal(fifty.filled.length + fifty.empty.length, 10)

    // 99% must not render as a full bar, or it reads as "nothing spent".
    const almost = barSegments(99, 14)
    assert.equal(almost.filled.length, 13)

    const full = barSegments(100, 14)
    assert.equal(full.filled.length, 14)
    assert.equal(full.empty, "")

    const unknown = barSegments(null, 8)
    assert.equal(unknown.filled, "")
    assert.equal(unknown.empty.length, 8)
})

test("meter rows put remaining over the limit in one column", () => {
    const value = snapshot()
    const row = meterRow("monthlyInput", value.meters.monthlyInput, "in")

    assert.equal(row.label, "in")
    assert.equal(row.value, "1.9B / 2.5B")
    assert.equal(row.percent, "76%")
    assert.equal(row.level, "ok")
    assert.equal(row.filled.length + row.empty.length, 14)

    const cap = meterRow("backstop", value.meters.backstop, "cap")
    assert.equal(cap.value, "$495.35 / $500", "a whole-dollar cap drops its cents")
    assert.equal(cap.percent, "99%")
})

test("columns align to a fixed width", () => {
    assert.equal(alignRight("1.9B", 6), "  1.9B")
    assert.equal(alignRight("abcdef", 6), "abcdef")
    assert.equal(alignLeft("in", 4), "in  ")
    // A value longer than its column is never truncated mid-figure.
    assert.equal(alignRight("$495.35 / $500.00", 4), "$495.35 / $500.00")
})

test("overview carries every field the dialog draws", () => {
    const view = overview(snapshot(), NOW, false)

    assert.equal(view.plan, "Plus · $4.99/month · active")
    assert.match(view.renews, /^Renews .* · in 19d 4h$/)
    assert.equal(view.monthly.length, 2)
    assert.equal(view.weekly.length, 2)
    assert.equal(view.monthly[0]?.label, "in")
    assert.equal(view.weekly[1]?.label, "out")
    assert.match(view.weeklyReset ?? "", /^resets .* · in 2d 0h$/)
    assert.equal(view.cap?.percent, "99%")
    assert.equal(view.searches, "0 / 500 used this month")
    assert.equal(view.wallet, "$0.00 · plan only, no credit fallback")
    assert.equal(view.models.length, 3)
    assert.equal(view.cache, "$35.33")
    assert.equal(view.stamp, "just now")
    assert.deepEqual(view.notices, [])
})

test("overview flags stale data and account notices", () => {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as Record<string, unknown> & { usage: Record<string, unknown> }
    raw.cancel_at_period_end = true
    raw.under_review = true
    raw.usage.recent_payg_calls_24h = 3
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    const view = overview(result.value, NOW + 30_000, true)
    assert.equal(view.stamp, "30s ago · cached")
    assert.equal(view.notices.length, 3)
    assert.match(view.notices[0] ?? "", /under review/)
    assert.match(view.notices[1] ?? "", /Cancels at period end/)
    assert.match(view.notices[2] ?? "", /3 call\(s\).*last 24h/)
})

test("overview handles an unlimited meter", () => {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as Record<string, unknown>
    ;(raw.quota as Record<string, unknown>).weekly_output_tokens = 0
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    const view = overview(result.value, NOW, false)
    assert.equal(view.weekly[1]?.percent, "unlimited")
    assert.equal(view.weekly[1]?.filled, "")
})

test("inspector mirrors the Context tab's grid", () => {
    const view = inspector(snapshot(), NOW, false)

    assert.equal(view.planName, "Plus · $4.99/month")
    assert.equal(view.status, "active")
    assert.equal(view.active, true)
    assert.match(view.renews, /2027/)
    assert.equal(view.renewsIn, "in 19d 4h")

    assert.equal(view.monthly.length, 2)
    assert.equal(view.monthly[0]?.label, "Input")
    assert.equal(view.monthly[1]?.label, "Output")
    assert.equal(view.weekly[0]?.label, "Input")
    assert.equal(view.weekly[1]?.label, "Output")
})

test("inspector stats carry percent, value and level for the bar", () => {
    const view = inspector(snapshot(), NOW, false)
    const input = view.monthly[0]!

    assert.equal(input.percentText, "76%")
    assert.equal(input.value, "1.9B / 2.5B")
    assert.equal(input.percent, 76)
    assert.equal(input.level, "ok")

    const output = view.monthly[1]!
    assert.equal(output.percentText, "98%")
    assert.equal(output.value, "245.7M / 250M")
})

test("the cap reads like a meter: percent, then money without whole-dollar cents", () => {
    const view = inspector(snapshot(), NOW, false)
    const cap = view.extras.find((extra) => extra.label === "Backstop cap")

    assert.equal(cap?.percentText, "99%", "the figure is separate so it can be bold")
    assert.equal(cap?.value, "$495.35 / $500", "the money stays whole, with no mid-amount break")
})

test("only the cap carries a percent; the other extras are plain values", () => {
    const view = inspector(snapshot(), NOW, false)
    for (const extra of view.extras) {
        if (extra.label === "Backstop cap") continue
        assert.equal(extra.percentText, undefined, `${extra.label} should be a plain value`)
    }
})

test("inspector extras are the four secondary readings", () => {
    const view = inspector(snapshot(), NOW, false)
    const labels = view.extras.map((extra) => extra.label)
    assert.deepEqual(labels, ["Backstop cap", "Search", "Wallet", "Cache saved"])

    const value = (label: string) => view.extras.find((extra) => extra.label === label)?.value
    assert.equal(value("Search"), "0 / 500")
    assert.equal(value("Wallet"), "$0.00 · Plan only")
    assert.equal(value("Cache saved"), "$35.33")
})

test("inspector model rows put name, factor and share in that order", () => {
    const view = inspector(snapshot(), NOW, false)

    assert.equal(view.models.length, 3)
    assert.equal(view.models[0]?.name, "deepseek-v4.1-flash")
    assert.equal(view.models[0]?.factor, "1×")
    assert.match(view.models[0]?.share ?? "", /^\d+\.\d%$/)
    assert.equal(view.models[1]?.name, "glm-5.4")
    assert.equal(view.models[1]?.factor, "12×")
    assert.equal(view.models[2]?.factor, "1.75×")
})

test("factor tags stay compact", () => {
    assert.equal(factorTag(1000), "1×")
    assert.equal(factorTag(12000), "12×")
    assert.equal(factorTag(1750), "1.75×")
    assert.equal(factorTag(30000), "30×")
})

test("inspector states no-plan and stale honestly", () => {
    const unsubscribed = snapshot("base-not-subscribed.json")
    const none = inspector(unsubscribed, NOW, false)
    assert.equal(none.active, false, "no active badge without a subscription")

    const stale = inspector(snapshot(), NOW + 30_000, true)
    assert.equal(stale.stale, true)
    assert.equal(stale.stamp, "30s ago")
})

test("inspector reports an unlimited meter without a bar", () => {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as Record<string, unknown>
    ;(raw.quota as Record<string, unknown>).weekly_output_tokens = 0
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    const view = inspector(result.value, NOW, false)
    const weeklyOut = view.weekly[1]!
    assert.equal(weeklyOut.percentText, "unlimited")
    assert.equal(weeklyOut.percent, null)
    assert.equal(weeklyOut.level, "unknown")
})

test("the panel stays neutral above 15% and turns red below it", () => {
    const view = inspector(snapshot(), NOW, false)
    // Everything on this account is healthy, so nothing is colored.
    for (const stat of [...view.monthly, ...view.weekly]) {
        assert.equal(stat.level, "ok", `${stat.label} should be neutral`)
    }

    // 10% left is under the panel's threshold.
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as { usage: { weighted_input_tokens: number } }
    raw.usage.weighted_input_tokens = 2_250_000_000 // 90% of 2.5B spent -> 10% left
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    const low = inspector(result.value, NOW, false)
    assert.equal(low.monthly[0]?.level, "critical")
    assert.equal(low.monthly[0]?.percentText, "10%")
    assert.equal(low.monthly[1]?.level, "ok", "a healthy meter beside it stays neutral")
})

test("the 15% threshold is exclusive", () => {
    assert.equal(INSPECTOR_TONE_PERCENT, 15)
})

test("the terminal bar fills from allowance left", () => {
    assert.deepEqual(tuiBar(0, 10), { filled: "", empty: "──────────" })
    assert.deepEqual(tuiBar(100, 10), { filled: "━━━━━━━━━━", empty: "" })

    const half = tuiBar(50, 10)
    assert.equal(half.filled.length, 5)
    assert.equal(half.filled.length + half.empty.length, 10)

    // A nearly-full allowance must not render as a full bar.
    const almost = tuiBar(99, 12)
    assert.equal(almost.filled.length, 11)

    // Any allowance left shows at least one filled cell.
    assert.equal(tuiBar(1, 12).filled.length, 1)

    const unknown = tuiBar(null, 8)
    assert.equal(unknown.filled, "")
    assert.equal(unknown.empty.length, 8)
})

test("the terminal dialog aligns every column across sections", () => {
    const view = tuiLayout(snapshot(), NOW, false)
    const columns = tuiColumns(view)
    const rows = [...view.monthly, ...view.weekly, ...(view.cap === null ? [] : [view.cap])]

    assert.deepEqual(columns, { label: 3, bar: 12, value: 14, percent: 3 })

    for (const row of rows) {
        const text = tuiRowText(row, columns)
        // Bars start at one column, values end at one column.
        assert.equal(text.indexOf(row.filled), columns.label + 2, `${row.label} bar start`)
        assert.equal(text.length, columns.label + columns.bar + columns.value + columns.percent + 6)
    }
})

test("the terminal dialog carries the plan, reset and footer copy", () => {
    const view = tuiLayout(snapshot(), NOW, false)

    assert.equal(view.title, "Quota & Usage")
    assert.equal(view.plan, "Plus")
    assert.equal(view.price, "$4.99/month")
    assert.equal(view.status, "active")
    assert.match(view.renews, /^Renews .* · in 19d 4h$/)
    assert.match(view.weeklyReset ?? "", /^Resets .* · in 2d 0h$/)
    assert.equal(view.searches, "0 / 500")
    assert.equal(view.wallet, "$0.00 · plan only")
    assert.equal(view.stamp, "updated just now")
    assert.equal(view.hints, "/quota refresh · esc to close")
    assert.equal(view.models[0]?.factor, "1×")
})

test("the terminal dialog says cached when the snapshot is stale", () => {
    const view = tuiLayout(snapshot(), NOW + 30_000, true)
    assert.equal(view.stamp, "updated 30s ago · cached")
})

test("the terminal dialog omits the cap when the plan has none", () => {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as Record<string, unknown>
    ;(raw.quota as Record<string, unknown>).max_usage_micro_cents = 0
    const result = parseSubscription(raw, { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) return

    const view = tuiLayout(result.value, NOW, false)
    assert.equal(view.cap, null, "no backstop row without a cap")
    // The remaining rows still align.
    const columns = tuiColumns(view)
    assert.equal(columns.label, 3)
})

test("every meter row separates a visible filled run from a visible track", () => {
    const view = tuiLayout(snapshot(), NOW, false)
    const rows = [...view.monthly, ...view.weekly, ...(view.cap === null ? [] : [view.cap])]

    for (const row of rows) {
        // A row with no empty cells means the track is invisible; the bar then
        // reads as a solid block and shows nothing about what is used.
        if (row.percent !== "100%") {
            assert.ok(row.empty.length > 0, `${row.label} needs a visible track`)
        }
        assert.ok(row.filled.length + row.empty.length === 12, `${row.label} bar width`)
        assert.notEqual(row.filled, row.empty, `${row.label} fill and track must differ`)
    }
})

test("the three tone bands each map to a distinct level", () => {
    const body = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as { usage: { weighted_input_tokens: number } }

    const level = (used: number): string => {
        const copy = structuredClone(body)
        copy.usage.weighted_input_tokens = used
        const result = parseSubscription(copy, { now: NOW })
        if (!result.ok) throw new Error("parse")
        return meterRow("monthlyInput", result.value.meters.monthlyInput, "in").level
    }

    assert.equal(level(600_000_000), "ok", "76% left is green")
    assert.equal(level(1_750_000_000), "warn", "30% left is yellow")
    assert.equal(level(2_275_000_000), "critical", "9% left is red")
})

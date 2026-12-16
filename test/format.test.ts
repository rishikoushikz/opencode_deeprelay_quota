import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { buildMeter } from "../src/core/compute.ts"
import {
    failureText,
    footerFailureSegments,
    footerSegments,
    footerText,
    formatCents,
    formatFactor,
    formatMicroCents,
    formatRelative,
    formatTimestamp,
    percentOf,
    reportText,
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

    assert.equal(text, "DT in 76% out 98% · wk 79% 98% · cap 99%")
})

test("compact footer fits a narrow terminal", () => {
    const text = footerText(snapshot(), { style: "compact", showWallet: false })
    assert.equal(text, "DT 76%/98% · 79%/98%")
})

test("wallet can be shown in the footer on request", () => {
    const text = footerText(snapshot(), { style: "full", showWallet: true })
    assert.match(text, /\$0\.00$/)
})

test("footer segments color each meter separately", () => {
    const segments = footerSegments(snapshot(), { style: "full", showWallet: false })
    const meters = segments.filter((segment) => /^\d+%$/.test(segment.text))

    assert.equal(meters.length, 5)
    assert.ok(meters.every((segment) => segment.level === "ok"))
    assert.equal(segments[0]?.level, "unknown", "the DT label is neutral")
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

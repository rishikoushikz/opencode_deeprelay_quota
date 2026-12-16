import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { buildMeter, levelFor, percentLeft, worst } from "../src/core/compute.ts"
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

test("monthly input remaining matches the live figures", () => {
    const { meters } = snapshot()
    const input = meters.monthlyInput

    assert.equal(input.limit, 2_500_000_000)
    assert.equal(input.used, 596_035_399)
    assert.equal(input.remaining, 1_903_964_601)
    assert.equal(percentLeft(input, 1), 76.1)
    assert.equal(percentLeft(input, 0), 76)
})

test("monthly output, weekly input and weekly output are computed independently", () => {
    const { meters } = snapshot()

    assert.equal(meters.monthlyOutput.remaining, 245_730_278)
    assert.equal(percentLeft(meters.monthlyOutput, 1), 98.2)

    assert.equal(meters.weeklyInput.remaining, 498_592_280)
    assert.equal(percentLeft(meters.weeklyInput, 1), 79.7)

    assert.equal(meters.weeklyOutput.remaining, 61_518_403)
    assert.equal(percentLeft(meters.weeklyOutput, 1), 98.4)
})

test("the usage backstop is metered in micro-cents", () => {
    const { meters } = snapshot()
    const cap = meters.backstop

    assert.equal(cap.unit, "microCents")
    assert.equal(cap.limit, 50_000_000_000)
    assert.equal(cap.used, 464_797_833)
    assert.equal(cap.remaining, 49_535_202_167)
    assert.equal(percentLeft(cap, 1), 99.0)
})

test("every live meter is green under the default thresholds", () => {
    const value = snapshot()
    assert.equal(value.overall, "ok")
    for (const id of ["monthlyInput", "monthlyOutput", "weeklyInput", "weeklyOutput", "backstop"] as const) {
        assert.equal(levelFor(percentLeft(value.meters[id], 6)), "ok", id)
    }
})

test("threshold boundaries are exact", () => {
    assert.equal(levelFor(50), "ok")
    assert.equal(levelFor(49.99), "warn")
    assert.equal(levelFor(20), "warn")
    assert.equal(levelFor(19.99), "critical")
    assert.equal(levelFor(0), "critical")
    assert.equal(levelFor(null), "unknown")
})

test("custom thresholds are honored", () => {
    const thresholds = { warnPercent: 80, criticalPercent: 40 }
    const value = snapshot()
    // 76.1% left is green by default, yellow once the bar moves to 80%.
    assert.equal(levelFor(percentLeft(value.meters.monthlyInput, 6), thresholds), "warn")
    assert.equal(levelFor(percentLeft(value.meters.monthlyOutput, 6), thresholds), "ok")
    assert.equal(levelFor(30, thresholds), "critical")
})

test("an overshot meter clamps at zero instead of going negative", () => {
    const meter = buildMeter("monthlyInput", 1000, 1500, "tokens")
    assert.equal(meter.remaining, 0)
    assert.equal(meter.percent, 0)
    assert.equal(levelFor(meter.percent), "critical")
})

test("a zero or negative cap means unlimited, not exhausted", () => {
    for (const limit of [0, -1]) {
        const meter = buildMeter("weeklyOutput", limit, 1234, "tokens")
        assert.equal(meter.limit, null)
        assert.equal(meter.remaining, null)
        assert.equal(meter.percent, null)
        assert.equal(levelFor(meter.percent), "unknown")
    }
})

test("worst() picks the most severe level", () => {
    assert.equal(worst(["ok", "ok"]), "ok")
    assert.equal(worst(["ok", "warn"]), "warn")
    assert.equal(worst(["ok", "critical", "warn"]), "critical")
    assert.equal(worst([]), "ok")
})

test("search allowance is reported as used over limit", () => {
    const value = snapshot()
    assert.deepEqual(value.searches, { used: 0, limit: 500 })
})

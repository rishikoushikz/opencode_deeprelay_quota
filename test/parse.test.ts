import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { parseSubscription } from "../src/core/parse.ts"
import type { QuotaSnapshot } from "../src/core/types.ts"

const FIXTURES = new URL("./fixtures/", import.meta.url)
const NOW = Date.parse("2026-12-16T05:17:22Z")

function fixture(name: string): unknown {
    return JSON.parse(readFileSync(fileURLToPath(new URL(name, FIXTURES)), "utf8"))
}

function parse(name: string, body?: unknown): QuotaSnapshot {
    const result = parseSubscription(body ?? fixture(name), { now: NOW })
    assert.equal(result.ok, true, `expected ${name} to parse`)
    if (!result.ok) throw new Error("unreachable")
    return result.value
}

test("parses the live Plus payload", () => {
    const snapshot = parse("plus-active.json")

    assert.equal(snapshot.subscribed, true)
    assert.equal(snapshot.status, "active")
    assert.equal(snapshot.plan.name, "Plus")
    assert.equal(snapshot.plan.key, "plus")
    assert.equal(snapshot.plan.priceCents, 499)
    assert.equal(snapshot.plan.currency, "usd")
    assert.equal(snapshot.plan.interval, "month")
    assert.equal(snapshot.plan.intervalCount, 1)
    assert.equal(snapshot.periodEnd, Date.parse("2027-01-04T10:15:33Z"))
    assert.equal(snapshot.weekResetsAt, Date.parse("2026-12-18T05:55:46Z"))
    assert.equal(snapshot.meterAvailable, true)
    assert.equal(snapshot.byModel.length, 5)
    assert.equal(snapshot.weeklyByModel.length, 1)
    assert.equal(snapshot.recentPaygCalls24h, 0)
    assert.deepEqual(snapshot.wallet, {
        balanceCents: 0,
        spendableCents: 0,
        freeCreditCents: 0,
        pendingDepositCents: 0,
    })
})

test("uses weighted tokens, not raw token counts", () => {
    const snapshot = parse("plus-active.json")
    const usage = fixture("plus-active.json") as {
        usage: {
            weighted_input_tokens: number
            weighted_output_tokens: number
            by_model: { weighted_input_tokens: number; weighted_output_tokens: number; input_tokens: number }[]
            payg_estimate: { input_tokens: number }
        }
    }

    const weightedInput = usage.usage.by_model.reduce((sum, model) => sum + model.weighted_input_tokens, 0)
    const weightedOutput = usage.usage.by_model.reduce((sum, model) => sum + model.weighted_output_tokens, 0)
    const rawInput = usage.usage.by_model.reduce((sum, model) => sum + model.input_tokens, 0)

    assert.equal(weightedInput, usage.usage.weighted_input_tokens)
    assert.equal(weightedOutput, usage.usage.weighted_output_tokens)
    assert.equal(rawInput, usage.usage.payg_estimate.input_tokens)
    // The meters must reflect the weighted figure, which is the larger one.
    assert.equal(snapshot.meters.monthlyInput.used, 596_035_399)
    assert.notEqual(snapshot.meters.monthlyInput.used, rawInput)

    const glm = snapshot.byModel.find((model) => model.model === "deeprelay/glm-5.4")
    assert.equal(glm?.usageFactorMilli, 12_000)
    assert.equal(glm?.weightedInputTokens, 51_997_620)
    assert.ok((glm?.weightedInputTokens ?? 0) > (glm?.inputTokens ?? 0))
})

test("parses the camelCase shape the generated SDK documents", () => {
    const snake = parse("plus-active.json")
    const camel = parse("plus-active-camel.json")

    assert.deepEqual(camel.meters, snake.meters)
    assert.equal(camel.plan.name, snake.plan.name)
    assert.equal(camel.periodEnd, snake.periodEnd)
    assert.equal(camel.weekResetsAt, snake.weekResetsAt)
    assert.equal(camel.searches?.limit, 500)
})

test("treats an unsubscribed organization as no plan, not as zero percent", () => {
    const snapshot = parse("base-not-subscribed.json")

    assert.equal(snapshot.subscribed, false)
    assert.equal(snapshot.meterAvailable, false)
    assert.equal(snapshot.overall, "none")
    assert.equal(snapshot.wallet?.balanceCents, 2500)
    assert.equal(snapshot.searches?.limit, 100)
    // Quota still describes the Base plan, so limits are present.
    assert.equal(snapshot.meters.monthlyInput.limit, 500_000_000)
})

test("a subscriber without a usage meter is unavailable, not empty", () => {
    const body = fixture("plus-active.json") as Record<string, unknown>
    delete body.usage
    const snapshot = parse("plus-active.json", body)

    assert.equal(snapshot.subscribed, true)
    assert.equal(snapshot.meterAvailable, false)
    assert.equal(snapshot.overall, "unavailable")
    assert.equal(snapshot.meters.monthlyInput.used, null)
    assert.equal(snapshot.meters.monthlyInput.remaining, null)
})

test("rejects malformed bodies with a typed failure instead of throwing", () => {
    for (const body of [
        null,
        [],
        "nope",
        42,
        {},
        { subscribed: "yes" },
        { error: { message: "boom" } },
        fixture("malformed.json"),
    ]) {
        const result = parseSubscription(body, { now: NOW })
        assert.equal(result.ok, false)
        if (result.ok) continue
        assert.equal(result.failure.kind, "invalid_response")
        assert.ok(result.failure.message.length > 0)
    }
})

test("ignores junk values without losing the rest of the payload", () => {
    const body = fixture("plus-active.json") as Record<string, unknown>
    const quota = body.quota as Record<string, unknown>
    quota.input_tokens_monthly = "2500000000"
    quota.output_tokens_monthly = "oops"
    body.current_period_end = "not-a-date"
    const usage = body.usage as Record<string, unknown>
    usage.by_model = [{ model: "deeprelay/x" }, null, { input_tokens: 5 }]

    const snapshot = parse("plus-active.json", body)

    // Numeric strings are accepted; junk is dropped, never NaN.
    assert.equal(snapshot.meters.monthlyInput.limit, 2_500_000_000)
    assert.equal(snapshot.meters.monthlyOutput.limit, null)
    assert.equal(snapshot.periodEnd, null)
    assert.equal(snapshot.byModel.length, 1)
    assert.equal(snapshot.byModel[0]?.model, "deeprelay/x")
    assert.ok(!Number.isNaN(snapshot.meters.monthlyInput.percent))
})

test("omits the search meter when the plan includes no searches", () => {
    const body = fixture("plus-active.json") as Record<string, unknown>
    ;(body.quota as Record<string, unknown>).searches_monthly = 0
    const snapshot = parse("plus-active.json", body)
    assert.equal(snapshot.searches, null)
})

test("tolerates a missing plan block", () => {
    const body = fixture("plus-active.json") as Record<string, unknown>
    delete body.plan
    const snapshot = parse("plus-active.json", body)
    assert.equal(snapshot.plan.name, "Unknown plan")
    assert.equal(snapshot.plan.priceCents, null)
})

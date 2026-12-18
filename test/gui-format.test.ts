import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { failureText, inspector, INSPECTOR_TONE_PERCENT, modelRows } from "../src/core/format.ts"
import { parseSubscription } from "../src/core/parse.ts"
import type { QuotaFailure, QuotaSnapshot } from "../src/core/types.ts"

const require = createRequire(import.meta.url)
type GuiFormat = {
    failureText: typeof failureText
    inspector: typeof inspector
    INSPECTOR_TONE_PERCENT: number
    modelRows: typeof modelRows
    headerPercent: (snapshot: QuotaSnapshot | null) => number | null
    percentLeft: (meter: QuotaSnapshot["meters"]["monthlyInput"], digits?: number) => number | null
}
const gui = require("../gui/format.js") as GuiFormat

const NOW = Date.parse("2026-12-16T05:17:22Z")

function raw(name: string): unknown {
    return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")) as unknown
}

function snapshot(name = "plus-active.json"): QuotaSnapshot {
    const result = parseSubscription(raw(name), { now: NOW })
    assert.equal(result.ok, true)
    if (!result.ok) throw new Error("unreachable")
    return result.value
}

test("desktop inspector matches the canonical format view", () => {
    for (const name of ["plus-active.json", "base-not-subscribed.json", "plus-active-camel.json"]) {
        const value = snapshot(name)
        for (const stale of [false, true]) {
            assert.deepEqual(gui.inspector(value, NOW, stale), inspector(value, NOW, stale), `${name} stale=${stale}`)
        }
    }
    const later = NOW + 30_000
    assert.deepEqual(gui.inspector(snapshot(), later, true), inspector(snapshot(), later, true))
    assert.deepEqual(gui.inspector(snapshot(), NOW + 1_000, false), inspector(snapshot(), NOW + 1_000, false))
})

test("desktop failure text matches the canonical failure text", () => {
    const kinds: QuotaFailure["kind"][] = [
        "missing_key",
        "unauthorized",
        "forbidden",
        "not_found",
        "rate_limited",
        "timeout",
        "network",
        "server_error",
        "invalid_response",
        "unknown",
    ]
    for (const kind of kinds) {
        const failure: QuotaFailure = { kind, message: "Something went wrong.", status: 500, requestId: "req_1" }
        assert.equal(gui.failureText(failure), failureText(failure), kind)
        const plain: QuotaFailure = { kind, message: "Only a message." }
        assert.equal(gui.failureText(plain), failureText(plain), `${kind} plain`)
    }
})

test("desktop tone threshold and model rows agree with the core", () => {
    assert.equal(gui.INSPECTOR_TONE_PERCENT, INSPECTOR_TONE_PERCENT)
    const value = snapshot()
    assert.deepEqual(gui.modelRows(value.byModel), modelRows(value.byModel))
    assert.equal(gui.modelRows(value.byModel, 1).length, 1)
})

test("header percent reads monthly input remaining, and stays quiet without a meter", () => {
    const active = snapshot()
    assert.equal(gui.headerPercent(active), active.meters.monthlyInput.percent)
    assert.equal(gui.headerPercent(snapshot("base-not-subscribed.json")), null)
    assert.equal(gui.headerPercent(null), null)
})

import assert from "node:assert/strict"
import { test } from "node:test"
import { readEnv, resolveConfig } from "../src/core/config.ts"

test("reads DEEPRELAY_API_KEY and nothing else", () => {
    const config = resolveConfig({ env: { DEEPRELAY_API_KEY: "deeprelay_live_abc" } })
    assert.equal(config.apiKey, "deeprelay_live_abc")
})

test("an apiKey option is ignored so a key cannot be committed in config", () => {
    const config = resolveConfig({ options: { apiKey: "deeprelay_live_committed" }, env: {} })
    assert.equal(config.apiKey, null)
})

test("blank values count as missing", () => {
    assert.equal(resolveConfig({ env: { DEEPRELAY_API_KEY: "   " } }).apiKey, null)
    assert.equal(resolveConfig({ env: {} }).apiKey, null)
})

/**
 * A GUI plugin runs in a browser window, where `process` does not exist.
 * An unguarded read throws at module scope and takes the whole plugin down,
 * which is exactly what made /quota fail in OpenCode Desktop.
 */
test("resolving config survives a runtime with no process global", () => {
    const saved = globalThis.process
    // @ts-expect-error -- deliberately removing the Node global.
    delete globalThis.process
    try {
        assert.equal(typeof readEnv("DEEPRELAY_API_KEY"), "undefined")
        const config = resolveConfig()
        assert.equal(config.apiKey, null, "no environment means no key, not a crash")
        assert.equal(config.baseUrl, "https://api.deeprelay.ai/v1")
        assert.equal(config.refreshIntervalMs, 60_000)
    } finally {
        globalThis.process = saved
    }
})

test("an explicit env still wins with no process global", () => {
    const saved = globalThis.process
    // @ts-expect-error -- deliberately removing the Node global.
    delete globalThis.process
    try {
        const config = resolveConfig({ env: { DEEPRELAY_API_KEY: "explicit" } })
        assert.equal(config.apiKey, "explicit")
    } finally {
        globalThis.process = saved
    }
})

test("options are clamped to sane ranges", () => {
    const config = resolveConfig({
        env: {},
        options: {
            refreshIntervalMs: 1,
            timeoutMs: 999_999,
            warnPercent: 200,
            criticalPercent: 90,
            footerStyle: "nonsense",
            cacheTtlMs: -5,
        },
    })
    assert.equal(config.refreshIntervalMs, 15_000, "refresh floor")
    assert.equal(config.timeoutMs, 60_000, "timeout ceiling")
    assert.equal(config.warnPercent, 50, "an out-of-range threshold falls back")
    assert.equal(config.criticalPercent, 49, "critical stays below warn")
    assert.equal(config.footerStyle, "full", "unknown style falls back")
    assert.equal(config.cacheTtlMs, 0, "cache TTL floor")
})

test("homeFooter is opt-in", () => {
    assert.equal(resolveConfig({ env: {} }).homeFooter, false)
    assert.equal(resolveConfig({ env: {}, options: { homeFooter: true } }).homeFooter, true)
})

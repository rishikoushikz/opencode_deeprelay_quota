import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { parseSubscription } from "../src/core/parse.ts"
import type { QuotaSnapshot } from "../src/core/types.ts"

const require = createRequire(import.meta.url)

interface FakeNode {
    kind: string
    props: Record<string, unknown>
    children: unknown[]
    text?: string
}
type NodeFactory = (props: Record<string, unknown>, children?: unknown[]) => FakeNode

function fakeUi(): Record<string, unknown> {
    const flat = (children: unknown[]): unknown[] =>
        children.flat().filter((child) => child !== null && child !== undefined)
    const container =
        (kind: string): NodeFactory =>
        (props, children = []) => ({
            kind,
            props,
            children: flat(children),
        })
    const leaf =
        (kind: string): NodeFactory =>
        (props, children = []) => ({
            kind,
            props,
            children: flat(children),
        })
    const text = (content: string | number, props: Record<string, unknown> = {}): FakeNode => ({
        kind: "text",
        props,
        children: [],
        text: String(content),
    })
    return {
        box: container("box"),
        row: container("row"),
        col: container("col"),
        divider: leaf("divider"),
        icon: (name: string, props: Record<string, unknown> = {}) => ({
            kind: "icon",
            props: { ...props, name },
            children: [],
        }),
        pill: leaf("pill"),
        button: leaf("button"),
        progressCircle: leaf("progressCircle"),
        text,
    }
}

function fakeView(): { Memo: (key: string, version: unknown, build: () => unknown) => unknown; dark: boolean; reducedMotion: boolean; Handler: (fn: unknown) => unknown } {
    return {
        dark: true,
        reducedMotion: false,
        Handler: (fn) => fn,
        Memo: (_key, _version, build) => build(),
    }
}

function collect(node: unknown, kind: string, found: FakeNode[] = []): FakeNode[] {
    if (node === null || typeof node !== "object") return found
    if (Array.isArray(node)) {
        for (const item of node) collect(item, kind, found)
        return found
    }
    const current = node as FakeNode
    if (current.kind === kind) found.push(current)
    for (const child of current.children ?? []) collect(child, kind, found)
    return found
}

function textOf(node: unknown): string {
    if (node === null || typeof node !== "object") return ""
    if (Array.isArray(node)) return node.map(textOf).join("")
    const current = node as FakeNode
    if (current.kind === "text") return current.text ?? ""
    return (current.children ?? []).map(textOf).join(" ")
}

function snapshot(name = "plus-active.json"): QuotaSnapshot {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8"),
    ) as unknown
    const result = parseSubscription(raw, { now: Date.parse("2026-12-16T05:17:22Z") })
    assert.equal(result.ok, true)
    if (!result.ok) throw new Error("unreachable")
    return result.value
}

const { createViews } = require("../gui/view.js") as {
    createViews: (deps: Record<string, unknown>) => {
        renderHeader: (view: unknown, state: unknown, props: Record<string, unknown>) => unknown
        renderPanel: (view: unknown, state: unknown) => unknown
    }
}

function views(options: { open?: boolean; refresh?: () => Promise<void> } = {}) {
    let opened: string | undefined
    const ui = fakeUi()
    const instance = createViews({
        ui,
        rpc: {
            state: () => ({ snapshot: null, failure: null, stale: false, loading: false }),
            refresh: options.refresh ?? (async () => {}),
            version: () => 0,
        },
        t: (key: string, args?: Record<string, unknown>) => {
            const defaults: Record<string, string> = {
                "panel.title": "Quota",
                "panel.unavailable": "Quota unavailable",
                "panel.loading": "Reading your DeepRelay plan…",
                "panel.plan": "Plan",
                "panel.renews": "Renews",
                "panel.monthly": "Monthly",
                "panel.weekly": "Weekly",
                "panel.topModels": "Top models",
                "panel.refresh": "Refresh",
                "panel.updated": "Updated {{stamp}}",
                "header.label": "DeepRelay quota",
                "header.labelPercent": "DeepRelay quota, {{percent}}% left",
                "header.labelFailure": "DeepRelay quota: {{message}}",
            }
            return (defaults[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
                args?.[name] === undefined ? "" : String(args[name]),
            )
        },
        openPanel: (sessionId?: string) => {
            opened = sessionId
        },
        panelOpen: () => options.open === true,
    })
    return { instance, opened: () => opened, ui }
}

test("header shows the monthly-input ring and percentage", () => {
    const { instance } = views()
    const value = snapshot()
    const state = { snapshot: value, failure: null, stale: false, loading: false }
    const tree = instance.renderHeader(fakeView(), state, { sessionId: "ses_1", compact: false })
    const rings = collect(tree, "progressCircle")
    assert.equal(rings.length, 1)
    assert.equal(rings[0]?.props.percentage, value.meters.monthlyInput.percent)
    const trigger = collect(tree, "row")[0]
    assert.match(String(trigger?.props.label), /DeepRelay quota, \d+% left/)
    assert.match(textOf(tree), /\d+%/)
})

test("compact header hides the percentage but keeps the ring", () => {
    const { instance } = views()
    const value = snapshot()
    const tree = instance.renderHeader(
        fakeView(),
        { snapshot: value, failure: null, stale: false, loading: false },
        { sessionId: "ses_1", compact: true },
    )
    assert.equal(collect(tree, "progressCircle").length, 1)
    assert.ok(!/\d+%/.test(textOf(tree)))
    const trigger = collect(tree, "row")[0]
    assert.match(String(trigger?.props.label), /DeepRelay quota, \d+% left/)
})

test("header press opens the quota panel for its session", () => {
    const { instance, opened } = views()
    const tree = instance.renderHeader(
        fakeView(),
        { snapshot: snapshot(), failure: null, stale: false, loading: false },
        { sessionId: "ses_9", compact: false },
    )
    const trigger = collect(tree, "row")[0]
    assert.equal(trigger?.props.role, "button")
    ;(trigger?.props.onPress as () => void)()
    assert.equal(opened(), "ses_9")
})

test("panel renders plan, meters, extras and models for a snapshot", () => {
    const { instance } = views()
    const value = snapshot()
    const tree = instance.renderPanel(fakeView(), {
        snapshot: value,
        failure: null,
        stale: false,
        loading: false,
    })
    const all = textOf(tree)
    assert.match(all, /Plan/)
    assert.match(all, /Renews/)
    assert.match(all, /Monthly/)
    assert.match(all, /Weekly/)
    assert.match(all, /Top models/)
    assert.match(all, /Backstop cap/)
    assert.match(all, /Updated /)
    assert.equal(collect(tree, "progressCircle").length, 0)
    assert.ok(collect(tree, "button").some((button) => button.props.text === "Refresh"))
    // Status is plain feedback (dot + text), not a pressed pill control.
    assert.match(all, /active/)
    assert.equal(collect(tree, "pill").length, 0)
    const status = collect(tree, "box").filter((box) => box.props.key === "status-dot")
    assert.equal(status.length, 1)
    assert.equal(status[0]?.props.fill, "status-success")
})

test("bars carry categorical identity colors, and risk overrides them", () => {
    const { instance } = views()
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as { usage: { weighted_input_tokens: number } }
    const fillColor = (used: number): string | undefined => {
        const copy = structuredClone(raw)
        copy.usage.weighted_input_tokens = used
        const parsed = parseSubscription(copy, { now: Date.parse("2026-12-16T05:17:22Z") })
        assert.equal(parsed.ok, true)
        if (!parsed.ok) return undefined
        const tree = instance.renderPanel(fakeView(), {
            snapshot: parsed.value,
            failure: null,
            stale: false,
            loading: false,
        })
        const fill = collect(tree, "box").find((box) => box.props.key === "fill")
        return fill?.props.fill as string | undefined
    }
    assert.equal(fillColor(600_000_000), "avatar-blue", "76% left keeps its monthly-input identity")
    assert.equal(fillColor(1_800_000_000), "status-warning", "28% left turns amber")
    assert.equal(fillColor(2_250_000_000), "status-danger", "10% left turns red")
})

test("every meter, extra and model row gets its own stable identity color", () => {
    const { instance } = views()
    const tree = instance.renderPanel(fakeView(), {
        snapshot: snapshot(),
        failure: null,
        stale: false,
        loading: false,
    })
    const dots = collect(tree, "box").filter((box) => box.props.key === "dot" || box.props.key === "model-dot")
    // 4 meter dots + 4 extra dots + 3 model dots
    assert.equal(dots.length, 11)
    const meterDots = dots.slice(0, 4).map((node) => node.props.fill)
    assert.deepEqual(meterDots, ["avatar-blue", "avatar-purple", "avatar-cyan", "avatar-pink"])
    for (const fill of dots.map((node) => node.props.fill)) {
        assert.match(String(fill), /^avatar-/)
    }
})

test("model identity colors are stable and spread over the palette", () => {
    const { modelColor, MODEL_PALETTE } = require("../gui/view.js") as {
        modelColor: (name: string) => string
        MODEL_PALETTE: string[]
    }
    for (const name of ["deepseek-v4.1-flash", "glm-5.4", "glm-5.3-flash"]) {
        const color = modelColor(name)
        assert.ok(MODEL_PALETTE.includes(color), `${name} uses a palette token`)
        assert.equal(modelColor(name), color, `${name} keeps its color`)
    }
    const colors = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(modelColor))
    assert.ok(colors.size >= 3, "names spread across the palette")
})

test("color opacity fades as remaining usage drops", () => {
    const { remainingOpacity } = require("../gui/view.js") as {
        remainingOpacity: (percent: number | null) => number
    }
    assert.equal(remainingOpacity(100), 1)
    assert.equal(remainingOpacity(null), 1)
    assert.equal(remainingOpacity(0), 0.35)
    assert.ok(remainingOpacity(80) > remainingOpacity(30), "fuller meter is more saturated")
    assert.ok(remainingOpacity(30) > remainingOpacity(10), "nearly spent meter fades")
    assert.ok(remainingOpacity(0) >= 0.35, "never fully invisible")
})

test("renews text wraps instead of truncating so the date is not cut off", () => {
    const { instance } = views()
    const tree = instance.renderPanel(fakeView(), {
        snapshot: snapshot(),
        failure: null,
        stale: false,
        loading: false,
    })
    const texts = collect(tree, "text")
    const renews = texts.find((node) => node.text === snapshotRenews())
    assert.ok(renews, "renews line is rendered")
    assert.equal(renews?.props.truncate, false)
    assert.equal(renews?.props.wrap, true)
    const plan = texts.find((node) => node.text?.startsWith("Plus ·"))
    assert.equal(plan?.props.truncate, false)
    assert.equal(plan?.props.wrap, true)
})

function snapshotRenews(): string {
    const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./fixtures/plus-active.json", import.meta.url)), "utf8"),
    ) as unknown
    const parsed = parseSubscription(raw, { now: Date.parse("2026-12-16T05:17:22Z") })
    if (!parsed.ok) throw new Error("fixture must parse")
    return require("../gui/format.js").inspector(
        parsed.value,
        Date.parse("2026-12-16T05:17:22Z"),
        false,
    ).renews as string
}

test("panel renders failure guidance without a snapshot", () => {
    const { instance } = views()
    const tree = instance.renderPanel(fakeView(), {
        snapshot: null,
        failure: { kind: "missing_key", message: "DEEPRELAY_API_KEY is not set." },
        stale: false,
        loading: false,
    })
    const all = textOf(tree)
    assert.match(all, /Quota unavailable/)
    assert.match(all, /DEEPRELAY_API_KEY/)
    assert.equal(collect(tree, "progressCircle").length, 0)
})

test("panel renders the loading line before the first answer", () => {
    const { instance } = views()
    const tree = instance.renderPanel(fakeView(), {
        snapshot: null,
        failure: null,
        stale: false,
        loading: true,
    })
    assert.match(textOf(tree), /Reading your DeepRelay plan/)
})

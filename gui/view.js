"use strict"
/**
 * Psychoscript views for the desktop header trigger and the Quota inspector tab.
 *
 * Structure mirrors the Context tab: micro-headers over a two-column grid,
 * hairline dividers between groups, and tabular figures so columns line up.
 *
 * Color system (every color is a semantic theme token, so light/dark follow):
 * - Identity colors: each meter, extra and model gets its own categorical color
 *   (avatar-* tokens), so a row can be recognized at a glance — the same reason
 *   the app's Context breakdown colors each row and its legend.
 * - Status colors: risk overrides identity. Below 30% remaining a meter turns
 *   amber (status-warning), below 15% red (status-danger). A healthy meter
 *   keeps its identity color, never green, so green stays reserved for the
 *   header ring / subscription dot where "healthy" is the whole message.
 * - Text stays neutral (text-base / text-weak); color is carried by the dot,
 *   bar fill and percentage figure only.
 */
const { failureText, headerPercent, inspector } = require("./format.js")

/** @type {Record<"neutral" | "ok" | "warn" | "danger", SemanticToken>} */
const TONE_COLOR = {
    neutral: "text-base",
    ok: "status-success",
    warn: "status-warning",
    danger: "status-danger",
}

/** Categorical identity color per meter / extra. */
/** @type {Record<string, SemanticToken>} */
const IDENTITY_COLOR = {
    "monthly-input": "avatar-blue",
    "monthly-output": "avatar-purple",
    "weekly-input": "avatar-cyan",
    "weekly-output": "avatar-pink",
    backstop: "avatar-orange",
    search: "avatar-green",
    wallet: "avatar-yellow",
    cache: "avatar-cyan",
}

/** Stable categorical palette for the model rows. */
/** @type {SemanticToken[]} */
const MODEL_PALETTE = [
    "avatar-blue",
    "avatar-purple",
    "avatar-cyan",
    "avatar-orange",
    "avatar-green",
    "avatar-pink",
    "avatar-yellow",
    "avatar-red",
]

/**
 * Maps a meter level to a color tone: healthy is green, nearly gone is red.
 * @param {string} level
 * @returns {"neutral" | "ok" | "warn" | "danger"}
 */
function tone(level) {
    if (level === "critical" || level === "danger") return "danger"
    if (level === "warn") return "warn"
    if (level === "ok") return "ok"
    return "neutral"
}

/**
 * Tone for a remaining percentage: green above 30%, amber below 30%, red below 15%.
 * @param {number | null} percent
 * @returns {"neutral" | "ok" | "warn" | "danger"}
 */
function percentTone(percent) {
    if (percent === null) return "neutral"
    if (percent < 15) return "danger"
    if (percent < 30) return "warn"
    return "ok"
}

/**
 * Status color for a risk reading (header ring and subscription dot).
 * @param {number | null} percent
 * @returns {SemanticToken}
 */
function statusColor(percent) {
    return TONE_COLOR[percentTone(percent)]
}

/**
 * Meter color: status overrides identity when a meter is low; otherwise the
 * meter keeps its categorical identity color.
 * @param {number | null} percent
 * @param {SemanticToken} identity
 * @returns {SemanticToken}
 */
function meterColor(percent, identity) {
    if (percent === null) return "text-muted"
    if (percent < 15) return "status-danger"
    if (percent < 30) return "status-warning"
    return identity
}

/**
 * Color intensity follows remaining usage: a full tank is saturated, a nearly
 * spent one fades toward the track so the bar reads as "almost gone" even in
 * grayscale. 100% -> 1.0, 0% -> 0.35.
 * @param {number | null} percent
 * @returns {number}
 */
function remainingOpacity(percent) {
    if (percent === null || !Number.isFinite(percent)) return 1
    const clamped = Math.max(0, Math.min(100, percent))
    return Math.round((0.35 + 0.65 * (clamped / 100)) * 100) / 100
}

/**
 * Stable identity color for a model name, so the same model keeps the same
 * dot across refreshes and between the panel and any future legend.
 * @param {string} name
 * @returns {SemanticToken}
 */
function modelColor(name) {
    let hash = 0
    for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
    return MODEL_PALETTE[hash % MODEL_PALETTE.length]
}

/**
 * @param {{
 *   ui: UiLibrary,
 *   rpc: { state: () => any, refresh: (force?: boolean) => Promise<void>, version: () => number },
 *   t: (key: string, args?: Record<string, any>) => string,
 *   openPanel: (sessionId?: string) => void,
 *   panelOpen: (sessionId?: string) => boolean,
 * }} deps
 */
function createViews(deps) {
    const { ui, rpc, t, openPanel, panelOpen } = deps

    /** Small categorical dot beside a label; identity stays stable under status colors. */
    function dot(key, color, size = 6, opacity = 1) {
        return ui.box({ key, w: size, h: size, radius: 999, fill: color, opacity })
    }

    function bar(stat, identity) {
        const width = stat.percent === null ? 0 : Math.max(0, Math.min(100, stat.percent))
        const color = meterColor(stat.percent === null ? null : stat.percent, identity)
        return ui.box(
            { key: "track", h: 4, w: "100%", mt: 6, radius: 999, fill: "border-base", clip: true },
            [
                ui.box({
                    key: "fill",
                    h: 4,
                    w: `${width}%`,
                    radius: 999,
                    fill: color,
                    opacity: remainingOpacity(stat.percent),
                }),
            ],
        )
    }

    /** One stat: colored dot + label, percent and value on a baseline, then the bar. */
    function statBlock(stat, index, identity) {
        const color = meterColor(stat.percent === null ? null : stat.percent, identity)
        const opacity = remainingOpacity(stat.percent)
        return ui.col({ key: `stat-${stat.label}-${index}`, grow: 1, minW: 132, gap: 0 }, [
            ui.row({ key: "label-row", gap: 5, align: "center" }, [
                dot("dot", identity, 5, opacity),
                ui.text(stat.label, { size: 11, color: "text-weak" }),
            ]),
            ui.row({ gap: 6, align: "center", mt: 4 }, [
                ui.text(stat.percentText, { size: 13, weight: "semibold", tabular: true, color, opacity }),
                ui.text(stat.value, { size: 11, color: "text-weak", tabular: true, truncate: true }),
            ]),
            bar(stat, identity),
        ])
    }

    function group(key, children) {
        return ui.col({ key, px: 16, py: 12, gap: 12 }, children)
    }

    /** Full-width hairline between groups, matching the tab's own rhythm. */
    function hairline(key) {
        return ui.divider({ key, color: "border-base" })
    }

    function fieldLabel(text) {
        return ui.text(text, { size: 11, color: "text-weak" })
    }

    function fieldValue(text, options) {
        return ui.text(text, { size: 13, weight: "medium", color: "text-base", truncate: true, ...(options || {}) })
    }

    function failureLines(failure) {
        return failureText(failure)
            .split("\n")
            .map((line, index) =>
                ui.text(line.length > 0 ? line : " ", {
                    key: `err-${index}`,
                    size: 12,
                    color: "status-danger",
                    wrap: true,
                }),
            )
    }

    /**
     * @param {View} view
     * @param {Record<string, any>} state
     * @param {Record<string, any>} props
     */
    function renderHeader(view, state, props) {
        // Memoized on the shared snapshot's version, plus the compact/open flags
        // the host changes without touching state.
        const version = `${rpc.version()}:${props.compact === true ? 1 : 0}:${panelOpen(props.sessionId) ? 1 : 0}`
        return view.Memo("deeprelay-quota-header", version, () => buildHeader(state, props))
    }

    /**
     * @param {Record<string, any>} state
     * @param {Record<string, any>} props
     */
    function buildHeader(state, props) {
        const snapshot = state.snapshot
        const failure = state.failure
        const percent = headerPercent(snapshot)
        const label =
            failure !== null && snapshot === null
                ? t("header.labelFailure", { message: failure.message })
                : percent === null
                  ? t("header.label")
                  : t("header.labelPercent", { percent: Math.floor(percent) })
        // The header answers "am I near a cap", so it is a pure status reading:
        // green comfortable, amber below 30%, red below 15%.
        const headerColor = statusColor(percent)
        const ringOpacity = remainingOpacity(percent)
        const children = [
            ui.progressCircle({
                key: "ring",
                percentage: percent === null ? 0 : percent,
                size: 14,
                strokeWidth: 2,
                track: "border-base",
                progress: headerColor,
                opacity: ringOpacity,
            }),
        ]
        if (!props.compact) {
            if (percent !== null) {
                children.push(
                    ui.text(`${Math.floor(percent)}%`, {
                        key: "pct",
                        size: 11,
                        tabular: true,
                        color: headerColor,
                    }),
                )
            } else if (failure !== null) {
                children.push(ui.icon("warning", { key: "warn", size: 12, color: "status-warning" }))
            }
        }
        return ui.row(
            {
                key: "trigger",
                role: "button",
                label,
                help: label,
                cursor: "pointer",
                pad: 2,
                px: 4,
                radius: 6,
                gap: 5,
                align: "center",
                hover: "surface-hover",
                selected: panelOpen(props.sessionId),
                onPress: () => openPanel(props.sessionId),
            },
            children,
        )
    }

    /**
     * @param {View} view
     * @param {Record<string, any>} state
     */
    function renderPanel(view, state) {
        return view.Memo("deeprelay-quota-panel", rpc.version(), () => buildPanel(state))
    }

    /**
     * @param {Record<string, any>} state
     */
    function buildPanel(state) {
        const snapshot = state.snapshot
        const failure = state.failure
        const data = snapshot === null ? null : inspector(snapshot, Date.now(), state.stale === true)
        /** @type {UiNode[]} */
        const sections = []
        const push = (node) => {
            if (sections.length > 0) sections.push(hairline(`sep-${sections.length}`))
            sections.push(node)
        }

        if (data === null) {
            const groupChildren = [fieldLabel(t("panel.unavailable"))]
            if (failure !== null) {
                groupChildren.push(...failureLines(failure))
            } else {
                groupChildren.push(ui.text(t("panel.loading"), { size: 12, color: "text-muted" }))
            }
            push(group("empty", groupChildren))
        } else {
            // 1. Plan and renewal
            const planHead = [fieldLabel(t("panel.plan"))]
            if (data.status.length > 0) {
                // Plain feedback, not a control: a dot and the status word.
                const statusColor = data.active ? "status-success" : "text-muted"
                planHead.push(
                    ui.row({ key: "status", gap: 4, align: "center" }, [
                        dot("status-dot", statusColor),
                        ui.text(data.status, { key: "status-text", size: 11, color: statusColor }),
                    ]),
                )
            }
            push(
                group("plan", [
                    ui.row({ gap: 12, wrap: true }, [
                        ui.col({ key: "plan-name", grow: 1, minW: 132, gap: 4 }, [
                            ui.row({ key: "plan-head", gap: 6, align: "center" }, planHead),
                            fieldValue(data.planName, { truncate: false, wrap: true }),
                        ]),
                        ui.col({ key: "renews", grow: 1, minW: 132, gap: 4 }, [
                            fieldLabel(t("panel.renews")),
                            fieldValue(data.renews, { truncate: false, wrap: true }),
                            data.renewsIn.length > 0
                                ? ui.text(data.renewsIn, { key: "renews-in", size: 11, color: "text-muted", wrap: true })
                                : null,
                        ]),
                    ]),
                ]),
            )

            // 2. Metered usage
            push(
                group("usage", [
                    ui.col({ key: "monthly", gap: 6 }, [
                        fieldLabel(t("panel.monthly")),
                        ui.row(
                            { key: "monthly-grid", gap: 12, wrap: true },
                            data.monthly.map((stat, index) =>
                                statBlock(stat, index, IDENTITY_COLOR[index === 0 ? "monthly-input" : "monthly-output"]),
                            ),
                        ),
                    ]),
                    ui.col({ key: "weekly", gap: 6 }, [
                        fieldLabel(t("panel.weekly")),
                        ui.row(
                            { key: "weekly-grid", gap: 12, wrap: true },
                            data.weekly.map((stat, index) =>
                                statBlock(stat, index, IDENTITY_COLOR[index === 0 ? "weekly-input" : "weekly-output"]),
                            ),
                        ),
                        data.weeklyReset !== null
                            ? ui.text(data.weeklyReset, { key: "weekly-reset", size: 11, color: "text-muted" })
                            : null,
                    ]),
                ]),
            )

            // 3. Secondary readings
            if (data.extras.length > 0) {
                const extraKey = (label) => {
                    if (label === "Backstop cap") return "backstop"
                    if (label === "Search") return "search"
                    if (label === "Wallet") return "wallet"
                    if (label === "Cache saved") return "cache"
                    return undefined
                }
                const extras = data.extras.map((extra, index) => {
                    const identity = IDENTITY_COLOR[extraKey(extra.label) ?? ""] ?? "text-muted"
                    const children = [
                        ui.row({ key: "label-row", gap: 5, align: "center" }, [
                            dot("dot", identity, 5),
                            fieldLabel(extra.label),
                        ]),
                    ]
                    if (extra.percentText !== undefined) {
                        const percent = Number.parseFloat(extra.percentText)
                        const color = meterColor(Number.isFinite(percent) ? percent : null, identity)
                        children.push(
                            ui.row({ key: "extra-line", gap: 6, align: "center", mt: 4 }, [
                                ui.text(extra.percentText, {
                                    size: 13,
                                    weight: "semibold",
                                    tabular: true,
                                    color,
                                }),
                                ui.text(extra.value, {
                                    size: 11,
                                    color: "text-weak",
                                    tabular: true,
                                    truncate: true,
                                }),
                            ]),
                        )
                    } else {
                        children.push(fieldValue(extra.value, { key: "extra-value" }))
                    }
                    return ui.col({ key: `extra-${index}`, grow: 1, minW: 132, gap: 4 }, children)
                })
                push(group("extras", [ui.row({ key: "extras-grid", gap: 12, wrap: true }, extras)]))
            }

            // 4. Models
            if (data.models.length > 0) {
                push(
                    group("models", [
                        ui.row({ key: "models-head", align: "center", justify: "between", gap: 8 }, [
                            fieldLabel(t("panel.topModels")),
                            ui.button({
                                key: "refresh",
                                text: t("panel.refresh"),
                                icon: "refresh",
                                size: "small",
                                variant: "ghost",
                                loading: state.loading === true,
                                onPress: () => void rpc.refresh(true),
                            }),
                        ]),
                        ui.col(
                            { key: "model-list", gap: 0 },
                            data.models.map((model, index) =>
                                ui.row(
                                    {
                                        key: `model-${index}`,
                                        gap: 8,
                                        align: "center",
                                        py: 5,
                                        px: 6,
                                        radius: 4,
                                        hover: "surface-hover",
                                    },
                                    [
                                        dot("model-dot", modelColor(model.name), 6),
                                        ui.text(model.name, {
                                            key: "name",
                                            grow: 1,
                                            size: 12,
                                            color: "text-base",
                                            truncate: true,
                                        }),
                                        ui.box({ key: "factor-chip", radius: 4, px: 5, fill: "surface-1" }, [
                                            ui.text(model.factor, {
                                                key: "factor",
                                                size: 10,
                                                mono: true,
                                                color: "text-weak",
                                                noWrap: true,
                                            }),
                                        ]),
                                        ui.text(model.share, {
                                            key: "share",
                                            size: 12,
                                            color: "text-weak",
                                            tabular: true,
                                            noWrap: true,
                                            textAlign: "end",
                                            minW: 36,
                                        }),
                                    ],
                                ),
                            ),
                        ),
                    ]),
                )
            }
        }

        // Footer: updated stamp and a failure marker when cached data is stale.
        const foot = ui.row({ key: "foot-row", align: "center", justify: "between", gap: 8, pt: 10 }, [
            ui.text(
                data === null ? t("panel.unavailable") : t("panel.updated", { stamp: data.stamp }),
                { key: "stamp", size: 11, color: "text-muted" },
            ),
            failure !== null
                ? ui.icon("warning", { key: "stale-warn", size: 12, color: "status-warning" })
                : null,
        ])
        sections.push(hairline("sep-foot"))
        sections.push(ui.col({ key: "foot", px: 16, pb: 12, gap: 0 }, [foot]))
        return ui.col(
            {
                key: "quota-panel",
                w: "100%",
                maxW: 340,
                gap: 0,
                color: "text-base",
                scrollY: true,
            },
            sections,
        )
    }

    return { renderHeader, renderPanel }
}

module.exports = {
    createViews,
    tone,
    percentTone,
    statusColor,
    meterColor,
    modelColor,
    remainingOpacity,
    TONE_COLOR,
    IDENTITY_COLOR,
    MODEL_PALETTE,
}

"use strict"

/**
 * Desktop part — Psychoscript window half.
 *
 * Quota lives where the app keeps its own session readings: a trigger in the
 * timeline header beside the context ring, and a tab in the right-hand
 * inspector next to Context. No floating pill above the composer, and no toast:
 * a number you have to dismiss is worse than one you can leave open.
 *
 * All fetching happens in the server part over RPC. A window cannot read
 * `DEEPRELAY_API_KEY`, and the page's CORS policy blocks api.deeprelay.ai.
 */

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const { createViews } = require("./view.js")
const { startQuota } = require("./state.js")

const TAB = "quota"

/** English fallback when the host has not loaded `locales/en.json`. */
const DEFAULTS = {
    "panel.title": "Quota",
    "command.open": "Show DeepRelay quota",
    "menu.open": "DeepRelay quota",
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

function interpolate(template, args) {
    if (!args) return template
    return template.replace(/\{\{(\w+)\}\}/g, (match, name) => {
        const value = args[name]
        return value === undefined || value === null ? "" : String(value)
    })
}

module.exports = plugin.defineWindow((ctx) => {
    const layout = ctx.GetService("Layout")
    const i18n = ctx.GetService("I18n")

    const t = (key, args) => (i18n.Has(key) ? i18n.T(key, args) : interpolate(DEFAULTS[key] ?? key, args))

    // One poller per window: the header and the panel share a snapshot.
    const quota = startQuota(ctx)

    const openPanel = (sessionId) => {
        // Home and draft screens have no session to hang a tab on.
        if (!sessionId) return
        layout.OpenPanel(TAB, { sessionId, mode: "select" })
    }

    const panelOpen = (sessionId) => {
        // Without a session the panel is not part of any session's strip.
        if (!sessionId) return false
        return layout.PanelState(TAB, sessionId) !== "closed"
    }

    const views = createViews({ ui, rpc: quota, t, openPanel, panelOpen })

    ctx.AddSlot({
        id: "header",
        at: "session.header",
        order: 10,
        render: (view, props) => views.renderHeader(view, quota.state(), props),
    })

    ctx.AddPanel({
        id: TAB,
        title: t("panel.title"),
        icon: "status",
        pane: "side",
        // Fixed points, as before: the pane opens at a predictable width and
        // the panel's own max-width stops the content stretching further when
        // the divider is dragged.
        width: 340,
        render: (view) => views.renderPanel(view, quota.state()),
    })

    // The side region's + menu, so the tab is found the way Context is.
    ctx.AddMenuItem({
        menu: "session.panel",
        id: TAB,
        title: t("menu.open"),
        icon: "status",
        order: 40,
        opened: (sessionId) => panelOpen(sessionId),
        run: (sessionId) => openPanel(sessionId),
    })

    ctx.AddCommand({
        id: "show",
        title: t("command.open"),
        group: "DeepRelay",
        featured: true,
        slash: { name: "quota", arguments: true },
        run: (input) => {
            if ((input ?? "").trim().toLowerCase() === "refresh") void quota.refresh(true)
            const session = ctx.GetService("Sessions").Routed()
            openPanel(session ? session.id : undefined)
        },
    })
})

import { Command, MenuItem, Panel, Plugin, Slot, Style, type PanelTab } from "@opencode/plugin/gui"
import { resolveConfig } from "./core/config.ts"
import { HeaderTrigger } from "./gui/header.tsx"
import { QuotaPanel } from "./gui/panel.tsx"
import { refreshQuota, startQuota } from "./gui/state.ts"
import css from "./gui/quota.css?inline"
import { DeepRelayQuota } from "./rpc.ts"

const TAB = "quota"

/**
 * Desktop part.
 *
 * Quota lives where the app keeps its own session readings: a trigger in the
 * timeline header beside the context ring, and a tab in the right-hand
 * inspector next to Context. No floating pill above the composer, and no toast:
 * a number you have to dismiss is worse than one you can leave open.
 *
 * All fetching happens in the server part over RPC. A window cannot read
 * `DEEPRELAY_API_KEY`, and the page's CORS policy blocks api.deeprelay.ai.
 */
export default Plugin.define({
    i18n: {
        en: {
            "panel.title": "Quota",
            "command.open": "Show DeepRelay quota",
            "menu.open": "DeepRelay quota",
        },
    },
    setup(ctx) {
        const config = resolveConfig({ options: ctx.options })
        const rpc = ctx.client.rpc(DeepRelayQuota)

        ctx.add(Style, css)
        // Module scope is one window, so the header and the panel share a poller
        // and a snapshot: one request a minute, not one per contribution.
        const stop = startQuota(rpc as never, config.refreshIntervalMs)

        const key = () => `${ctx.id}:${TAB}`

        const open = () => {
            const session = ctx.sessions.current()
            // Home and draft screens have no session to hang a tab on.
            if (!session) return
            ctx.layout.open(key(), session, { tab: "select" })
        }

        ctx.add(Slot, {
            at: "session.header",
            order: 10,
            render: (input) => (
                <HeaderTrigger
                    compact={input.compact}
                    opened={ctx.layout.state(key(), input.session) !== "closed"}
                    open={open}
                />
            ),
        })

        // A stable tab object: the docs warn that a new one remounts the trigger.
        const tab: PanelTab = {
            id: TAB,
            get title() {
                return ctx.t("panel.title")
            },
            closable: "hover",
        }

        ctx.add(Panel, {
            id: TAB,
            region: "side",
            // Fixed pixels, not "narrow": the pane opens at a predictable width,
            // and the panel's own max-width stops the content growing further
            // when the divider is dragged.
            width: 340,
            list: (input) => (input.open.includes(TAB) ? [tab] : []),
            render: () => <QuotaPanel />,
        })

        // The side region's + menu, so the tab is found the way Context is.
        ctx.add(
            MenuItem,
            (): MenuItem => {
                const session = ctx.sessions.current()
                return {
                    menu: "session.panel",
                    id: TAB,
                    title: ctx.t("menu.open"),
                    icon: "status",
                    order: 40,
                    opened: !!session && ctx.layout.state(key(), session) !== "closed",
                    run: open,
                }
            },
        )

        ctx.add(
            Command,
            (): Command => ({
                id: "show",
                title: ctx.t("command.open"),
                group: "DeepRelay",
                featured: true,
                slash: { name: "quota", arguments: true },
                run: (input) => {
                    if ((input ?? "").trim().toLowerCase() === "refresh") void refreshQuota(true)
                    open()
                },
            }),
        )

        return () => stop()
    },
})

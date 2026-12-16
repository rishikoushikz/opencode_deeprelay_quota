import { Plugin } from "@opencode/plugin"
import { resolveConfig } from "./core/config.ts"

/**
 * Server part.
 *
 * It exists so one `plugins` entry in `opencode.json(c)` loads the whole
 * package: OpenCode loads the TUI part of a plugin its server loads. A
 * TUI-only package would have to be configured separately in `cli.json`.
 *
 * The quota itself is read in the TUI process, which is where the footer slots
 * and slash commands live. Nothing here reads or logs the API key.
 */
export default Plugin.define({
    id: "deeprelay-quota",
    setup(context) {
        const config = resolveConfig({ options: context.options })

        if (config.debug) {
            console.log(
                `[deeprelay-quota] loaded; TUI part renders the footer and /quota. Key ${config.apiKey === null ? "missing" : "present"}.`,
            )
        }
    },
})

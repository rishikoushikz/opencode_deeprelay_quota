import { Plugin } from "@opencode/plugin"
import { SubscriptionCache } from "./core/client.ts"
import { resolveConfig } from "./core/config.ts"
import { DeepRelayQuota } from "./rpc.ts"

/**
 * Server part.
 *
 * Two jobs:
 * 1. It makes one `plugins` entry in `opencode.json(c)` load the whole package:
 *    OpenCode loads the TUI and GUI parts of a plugin its server loads.
 * 2. It is the only process that reads `DEEPRELAY_API_KEY` and calls DeepRelay.
 *    The desktop window can do neither (no environment access, and the page's
 *    CORS policy blocks the API), so it reads quota through the RPC below.
 *
 * The TUI part reads quota in-process instead, because a local terminal
 * attached to a remote server would otherwise need that server's credentials.
 */
export default Plugin.define({
    id: "deeprelay-quota",
    async setup(context) {
        const config = resolveConfig({ options: context.options })

        // One cache for every desktop window: they share an account, and the
        // TTL keeps DeepRelay's rate limit untouched.
        const cache = new SubscriptionCache({
            apiKey: config.apiKey ?? "",
            baseUrl: config.baseUrl,
            timeoutMs: config.timeoutMs,
            cacheTtlMs: config.cacheTtlMs,
            backoffBaseMs: config.refreshIntervalMs,
        })

        await context.rpc.register(DeepRelayQuota, {
            read: async (input, call) => {
                const force = (input as { force?: unknown }).force === true
                const result = await cache.load(force)

                // The error factory lives on the call context, not the plugin context.
                if (result.snapshot === null && result.failure !== null) {
                    return call.error("unavailable", result.failure.message, {})
                }

                return {
                    ...(result.snapshot === null
                        ? {}
                        : { snapshot: result.snapshot as unknown as Record<string, unknown> }),
                    ...(result.failure === null ? {} : { failure: result.failure as unknown as Record<string, unknown> }),
                    stale: result.stale,
                }
            },
        })

        if (config.debug) {
            console.log(
                `[deeprelay-quota] loaded; desktop reads quota over RPC. Key ${config.apiKey === null ? "missing" : "present"}.`,
            )
        }
    },
})

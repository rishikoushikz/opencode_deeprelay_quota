import { Rpc } from "@opencode/plugin/rpc"

/**
 * The contract between the server part (which holds the API key and talks to
 * DeepRelay) and the desktop window (which must not: its fetches are subject
 * to the page's CORS policy and it cannot read the key from the environment).
 *
 * JSON Schema, so no validator dependency is added.
 */
const snapshotSchema = {
    type: "object",
    additionalProperties: true,
} as const

const failureSchema = {
    type: "object",
    properties: {
        kind: { type: "string" },
        message: { type: "string" },
        status: { type: "number" },
        requestId: { type: "string" },
    },
    required: ["kind", "message"],
    additionalProperties: true,
} as const

export const DeepRelayQuota = Rpc.define({
    id: "deeprelay-quota",
    methods: {
        read: {
            input: {
                type: "object",
                properties: {
                    /** Bypass the server-side TTL cache. */
                    force: { type: "boolean" },
                },
                additionalProperties: false,
            },
            output: {
                type: "object",
                properties: {
                    snapshot: snapshotSchema,
                    failure: failureSchema,
                    stale: { type: "boolean" },
                },
                required: ["stale"],
                additionalProperties: false,
            },
            errors: {
                unavailable: {
                    type: "object",
                    properties: { message: { type: "string" } },
                    required: ["message"],
                    additionalProperties: false,
                },
            },
        },
    },
    events: {},
})

export type QuotaRpc = typeof DeepRelayQuota

import { usePlugin } from "@opencode/plugin/gui"
import { For, Show } from "solid-js"
import { failureText, inspector, type InspectorStat } from "../core/format.ts"
import type { QuotaLevel } from "../core/types.ts"
import { quotaView, refreshQuota } from "./state.ts"

const LEVEL_CLASS: Readonly<Record<QuotaLevel, string>> = {
    ok: "drq-ok",
    warn: "drq-warn",
    critical: "drq-crit",
    unknown: "",
    none: "",
    unavailable: "",
}

function Bar(props: { readonly stat: InspectorStat }) {
    const width = () => (props.stat.percent === null ? 0 : Math.max(0, Math.min(100, props.stat.percent)))
    return (
        <span class={`drq-bar ${LEVEL_CLASS[props.stat.level]}`} aria-hidden="true">
            <span class="drq-bar-track" />
            <span class="drq-bar-fill" style={{ width: `${width()}%` }} />
        </span>
    )
}

/** One stat block: label, percent left, remaining over limit, thin bar. */
function Stat(props: { readonly stat: InspectorStat }) {
    return (
        <div class="drq-stat">
            <span class="drq-field-label">{props.stat.label}</span>
            <span class="drq-stat-head">
                <span class={`drq-stat-percent ${LEVEL_CLASS[props.stat.level]}`}>{props.stat.percentText}</span>
                <span class="drq-muted">left</span>
            </span>
            <span class="drq-muted">{props.stat.value}</span>
            <Bar stat={props.stat} />
        </div>
    )
}

/**
 * The Quota inspector tab.
 *
 * Mirrors the Context tab: the same two-column grid used for its summary, a
 * muted label above each value, and one row per reading. Section labels are
 * sentence case to match the host's own headings.
 */
export function QuotaPanel() {
    // The host's own components live on the plugin context, not as exports.
    const ui = usePlugin().ui
    const view = () => quotaView()

    const data = () => {
        const snapshot = view().snapshot
        return snapshot === null ? null : inspector(snapshot, Date.now(), view().stale)
    }

    return (
        <div class="drq">
            <Show
                when={data()}
                fallback={
                    <div class="drq-field">
                        <span class="drq-field-label">Quota unavailable</span>
                        <span class="drq-muted">
                            {view().failure === null ? "Reading your DeepRelay plan…" : failureText(view().failure!)}
                        </span>
                    </div>
                }
            >
                {(d) => (
                    <>
                        <div class="drq-grid">
                            <div class="drq-field">
                                <span class="drq-field-label">Plan</span>
                                <span class="drq-field-value">
                                    <span>{d().planName}</span>
                                    <Show when={d().active}>
                                        <span class="drq-badge">{d().status}</span>
                                    </Show>
                                </span>
                            </div>
                            <div class="drq-field">
                                <span class="drq-field-label">Renews</span>
                                <span class="drq-field-value">
                                    <span>{d().renews}</span>
                                    <span class="drq-muted">{d().renewsIn}</span>
                                </span>
                            </div>
                        </div>

                        <div class="drq-section">
                            <span class="drq-label">Monthly</span>
                            <div class="drq-grid">
                                <For each={d().monthly}>{(stat) => <Stat stat={stat} />}</For>
                            </div>
                        </div>

                        <div class="drq-section">
                            <span class="drq-label">Weekly</span>
                            <div class="drq-grid">
                                <For each={d().weekly}>{(stat) => <Stat stat={stat} />}</For>
                            </div>
                            <Show when={d().weeklyReset}>
                                <span class="drq-muted">{d().weeklyReset}</span>
                            </Show>
                        </div>

                        <Show when={d().extras.length > 0}>
                            <div class="drq-grid">
                                <For each={d().extras}>
                                    {(extra) => (
                                        <div class="drq-field">
                                            <span class="drq-field-label">{extra.label}</span>
                                            <span class="drq-field-value">{extra.value}</span>
                                        </div>
                                    )}
                                </For>
                            </div>
                        </Show>

                        <Show when={d().models.length > 0}>
                            <div class="drq-section">
                                <div class="drq-section-head">
                                    <span class="drq-label">Top models</span>
                                    <ui.Button
                                        variant="ghost"
                                        size="small"
                                        icon="refresh"
                                        busy={view().loading}
                                        onClick={() => void refreshQuota(true)}
                                    >
                                        Refresh
                                    </ui.Button>
                                </div>
                                <div class="drq-models">
                                    <For each={d().models}>
                                        {(model) => (
                                            <div class="drq-model">
                                                <span class="drq-model-name">{model.name}</span>
                                                <span class="drq-model-factor">{model.factor}</span>
                                                <span class="drq-model-share">{model.share}</span>
                                            </div>
                                        )}
                                    </For>
                                </div>
                            </div>
                        </Show>

                        <div class="drq-foot drq-muted">
                            <span>Updated {d().stamp}</span>
                            <Show when={view().failure !== null}>
                                <ui.Icon name="warning" size="small" />
                            </Show>
                        </div>
                    </>
                )}
            </Show>
        </div>
    )
}

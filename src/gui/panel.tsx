import { usePlugin } from "@opencode/plugin/gui"
import { For, Show } from "solid-js"
import { failureText, inspector, type InspectorStat } from "../core/format.ts"
import type { QuotaLevel } from "../core/types.ts"
import { quotaView, refreshQuota } from "./state.ts"

/** Only a meter that is nearly gone earns color; everything else stays neutral. */
function tone(level: QuotaLevel): "neutral" | "warn" | "danger" {
    if (level === "critical") return "danger"
    if (level === "warn") return "warn"
    return "neutral"
}

function Bar(props: { readonly stat: InspectorStat }) {
    const width = () => (props.stat.percent === null ? 0 : Math.max(0, Math.min(100, props.stat.percent)))
    return (
        <span class="drq-bar" aria-hidden="true">
            <span class="drq-bar-fill" style={{ width: `${width()}%` }} />
        </span>
    )
}

/** One stat: label, percent and value on a single baseline, then the bar. */
function Stat(props: { readonly stat: InspectorStat }) {
    return (
        <div class="drq-stat" data-tone={tone(props.stat.level)}>
            <span class="drq-stat-label">{props.stat.label}</span>
            <span class="drq-stat-line">
                <span class="drq-stat-percent">{props.stat.percentText}</span>
                <span class="drq-stat-value">{props.stat.value}</span>
            </span>
            <Bar stat={props.stat} />
        </div>
    )
}

/**
 * The Quota inspector tab.
 *
 * Structure mirrors the Context tab: micro-headers over a two-column grid,
 * hairline dividers between groups, and numbers set tabular so columns line up.
 * Color is reserved for a meter that is nearly spent.
 */
export function QuotaPanel() {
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
                    <div class="drq-group">
                        <span class="drq-label">Quota unavailable</span>
                        <Show
                            when={view().failure !== null}
                            fallback={<span class="drq-muted">Reading your DeepRelay plan…</span>}
                        >
                            <span class="drq-error">{failureText(view().failure!)}</span>
                        </Show>
                    </div>
                }
            >
                {(d) => (
                    <>
                        {/* 1. Plan and renewal */}
                        <div class="drq-group">
                            <div class="drq-grid">
                                <div class="drq-field">
                                    <span class="drq-field-head">
                                        <span class="drq-field-label">Plan</span>
                                        <Show when={d().active}>
                                            <span class="drq-badge" data-active="true">
                                                <span class="drq-dot" />
                                                {d().status}
                                            </span>
                                        </Show>
                                    </span>
                                    <span class="drq-field-value drq-nowrap">{d().planName}</span>
                                </div>
                                <div class="drq-field">
                                    <span class="drq-field-label">Renews</span>
                                    <span class="drq-field-value">{d().renews}</span>
                                    <span class="drq-sub">{d().renewsIn}</span>
                                </div>
                            </div>
                        </div>

                        {/* 2. Metered usage */}
                        <div class="drq-group">
                            <div class="drq-block">
                                <div class="drq-label">Monthly</div>
                                <div class="drq-grid">
                                    <For each={d().monthly}>{(stat) => <Stat stat={stat} />}</For>
                                </div>
                            </div>
                            <div class="drq-block">
                                <div class="drq-label">Weekly</div>
                                <div class="drq-grid">
                                    <For each={d().weekly}>{(stat) => <Stat stat={stat} />}</For>
                                </div>
                                <Show when={d().weeklyReset}>
                                    <div class="drq-reset">{d().weeklyReset}</div>
                                </Show>
                            </div>
                        </div>

                        {/* 3. Secondary readings */}
                        <Show when={d().extras.length > 0}>
                            <div class="drq-group">
                                <div class="drq-grid">
                                    <For each={d().extras}>
                                        {(extra) => (
                                            <div class="drq-field">
                                                <span class="drq-field-label">{extra.label}</span>
                                                <Show
                                                    when={extra.percentText !== undefined}
                                                    fallback={
                                                        <span class="drq-field-value">{extra.value}</span>
                                                    }
                                                >
                                                    {/* A meter's type, without the bar. */}
                                                    <span class="drq-stat-line" style={{ "margin-top": "0" }}>
                                                        <span class="drq-stat-percent">{extra.percentText}</span>
                                                        <span class="drq-stat-value">{extra.value}</span>
                                                    </span>
                                                </Show>
                                            </div>
                                        )}
                                    </For>
                                </div>
                            </div>
                        </Show>

                        {/* 4. Models */}
                        <Show when={d().models.length > 0}>
                            <div class="drq-group">
                                <div class="drq-subhead">
                                    <span class="drq-label">Top models</span>
                                    <button
                                        type="button"
                                        class="drq-refresh"
                                        disabled={view().loading}
                                        onClick={() => void refreshQuota(true)}
                                    >
                                        <ui.Icon name="refresh" size="small" class="drq-refresh-icon" />
                                        Refresh
                                    </button>
                                </div>
                                <div class="drq-models">
                                    <For each={d().models}>
                                        {(model) => (
                                            <div class="drq-model">
                                                <span class="drq-model-name">{model.name}</span>
                                                <span class="drq-factor">{model.factor}</span>
                                                <span class="drq-model-share">{model.share}</span>
                                            </div>
                                        )}
                                    </For>
                                </div>
                            </div>
                        </Show>

                        <div class="drq-foot">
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

import { Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { quotaView } from "./state.ts"

const RADIUS = 6
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export interface HeaderTriggerProps {
    /** True when the header is short on room; only the ring is drawn then. */
    readonly compact: boolean
    readonly opened: boolean
    readonly open: () => void
}

/**
 * The header trigger: a ring and a percentage, sitting beside the app's own
 * context ring. A ring rather than an icon because the reading is a share, and
 * a share is what a ring shows. It inherits the header's color, so it needs no
 * theme lookup of its own.
 */
export function HeaderTrigger(props: HeaderTriggerProps) {
    // The host's own components live on the plugin context, not as exports.
    const ui = usePlugin().ui
    const view = () => quotaView()

    const percent = () => {
        const snapshot = view().snapshot
        if (snapshot === null || !snapshot.subscribed || !snapshot.meterAvailable) return null
        // The worst meter, not the monthly input: the header answers "am I near a cap".
        const levels = snapshot.overall
        return levels === "none" || levels === "unavailable" ? null : snapshot.meters.monthlyInput.percent
    }

    const label = () => {
        if (view().failure !== null && view().snapshot === null) {
            return `DeepRelay quota: ${view().failure!.message}`
        }
        const value = percent()
        return value === null ? "DeepRelay quota" : `DeepRelay quota, ${Math.floor(value)}% left`
    }

    const arc = () => {
        const value = percent()
        // An unknown share draws the full track, never an empty ring that reads as 0%.
        if (value === null) return 0
        return (Math.max(0, Math.min(100, value)) / 100) * CIRCUMFERENCE
    }

    const arcStyle = () => ({
        "stroke-dasharray": `${arc()} ${CIRCUMFERENCE}`,
        transform: "rotate(-90deg)",
        "transform-origin": "8px 8px",
    })

    return (
        <ui.Tooltip value={label()}>
            <button
                type="button"
                class="drq-trigger"
                aria-label={label()}
                aria-pressed={props.opened}
                onClick={props.open}
            >
                <svg class="drq-ring" viewBox="0 0 16 16" aria-hidden="true">
                    <circle class="drq-ring-track" cx="8" cy="8" r={RADIUS} />
                    <circle class="drq-ring-arc" cx="8" cy="8" r={RADIUS} style={arcStyle()} />
                </svg>
                <Show when={!props.compact}>
                    <Show
                        when={percent() !== null}
                        fallback={
                            <Show when={view().failure !== null}>
                                <ui.Icon name="warning" size="small" />
                            </Show>
                        }
                    >
                        <span class="drq-trigger-percent">{Math.floor(percent()!)}%</span>
                    </Show>
                </Show>
            </button>
        </ui.Tooltip>
    )
}

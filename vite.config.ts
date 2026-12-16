import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"

/** Builds the `./gui-experimental` CommonJS bundle the desktop app loads. */
export default defineConfig({ plugins: [gui()] })

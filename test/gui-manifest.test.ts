import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

const root = new URL("../", import.meta.url)

function read<T>(path: string): T {
    return JSON.parse(readFileSync(new URL(path, root), "utf8")) as T
}

interface PackageJson {
    version: string
    exports: Record<string, string>
    files: string[]
    dependencies: Record<string, string>
}

test("package exports ./gui-experimental as a Psychoscript plugin.toml manifest", () => {
    const pkg = read<PackageJson>("package.json")
    assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml")
    assert.equal(pkg.exports["."], "./src/index.ts")
    assert.equal(pkg.exports["./tui"], "./src/tui.tsx")
    assert.equal(pkg.exports["./rpc"], "./src/rpc.ts")
    assert.ok(pkg.files.includes("gui"), "gui/ must be published")
    assert.ok(!pkg.files.includes("dist"), "the legacy bundle folder must not be published")

    const manifest = new URL(pkg.exports["./gui-experimental"] ?? "", root)
    assert.ok(existsSync(manifest), "the exported manifest exists")
    assert.ok(statSync(fileURLToPath(manifest)).isFile())
    assert.ok(!existsSync(new URL("dist/gui-experimental.cjs", root)), "legacy .cjs bundle removed")
})

test("plugin.toml carries the fields the host requires and points at a real .js entry", () => {
    const pkg = read<PackageJson>("package.json")
    const toml = readFileSync(new URL("gui/plugin.toml", root), "utf8")

    const field = (name: string): string | undefined => {
        const match = toml.match(new RegExp(`^${name}\\s*=\\s*"([^"]+)"`, "m"))
        return match?.[1]
    }

    assert.equal(field("id"), "deeprelay-quota")
    assert.equal(field("name"), "DeepRelay Quota")
    assert.equal(field("version"), pkg.version)
    assert.match(field("contract") ?? "", /^1\.\d+$/)
    assert.equal(field("entry"), "init.js")
    assert.ok(toml.startsWith("#:schema "), "schema hint for editor completion")

    // Server.RpcAsync posts to the local OpenCode server, which the host gates
    // behind `server-write` for default-deny Psychoscript plugins.
    const capabilities = toml.match(/^capabilities\s*=\s*\[([^\]]*)\]/m)?.[1] ?? ""
    assert.match(capabilities, /"server-write"/)
    assert.doesNotMatch(capabilities, /"network"/, "all DeepRelay traffic stays in the server part")

    const entry = new URL(`gui/${field("entry")}`, root)
    assert.ok(existsSync(entry), "entry module exists")
    const source = readFileSync(entry, "utf8")
    assert.match(source, /require\("@opencode\/plugin"\)/)
    assert.match(source, /defineWindow\(/)
    assert.match(source, /module\.exports\s*=/)
    assert.match(source, /require\("@opencode\/ui"\)/)
})

test("gui folder is zero-build CommonJS: no legacy GUI imports or bundler config", () => {
    const files = ["gui/init.js", "gui/state.js", "gui/view.js", "gui/format.js"]
    for (const file of files) {
        const source = readFileSync(new URL(file, root), "utf8")
        assert.ok(!source.includes("@opencode/plugin/gui\""), `${file} has no legacy GUI import`)
        assert.ok(!source.includes("@opencode/plugin/gui/"), `${file} has no legacy GUI subpath import`)
        assert.ok(!/^\s*import\s/m.test(source), `${file} is plain CommonJS`)
    }
    const guiPkg = read<{ type?: string }>("gui/package.json")
    assert.equal(guiPkg.type, "commonjs")
    assert.ok(!existsSync(new URL("vite.config.ts", root)), "vite config removed")
    assert.ok(!existsSync(new URL("tsconfig.gui.json", root)), "legacy gui tsconfig removed")
    assert.ok(existsSync(new URL("gui/tsconfig.json", root)), "psychoscript tsconfig present")
})

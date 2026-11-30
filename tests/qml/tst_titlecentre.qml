// ctest: file reads
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The title bar's words and keys sit on the middle of the bar's face (the bar less
// the bottom edge its own fill draws: Hi-Fi's seam, and the frame's rim along its
// top: Gel), on each built-in theme as it ships.
Item {
    width: 900; height: 100
    TitleBar { id: title; width: 900; showAccount: true }

    TestCase {
        name: "TitleCentre"
        when: windowShown
        property var saved: ({})

        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() {
            for (const k in saved) { if (saved[k] === undefined) delete Theme.ts[k]; else Theme.ts[k] = saved[k] }
            saved = ({}); Theme.tsChanged(); wait(20)
        }

        // the account button hidden and shown again lays out without a binding loop, and takes no room hidden
        function test_account_button_shows_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            const row = title.buttonRow
            title.showAccount = false
            wait(30)
            const w = row.width
            title.showAccount = true
            wait(30)
            verify(row.width > w, "the shown button takes room: " + row.width + " vs " + w)
            title.showAccount = false
            wait(30)
            compare(row.width, w)
            title.showAccount = true
            wait(30)
        }
        function themeFile(id) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/" + id + "/theme.json"), false)
            r.send()
            if (!r.responseText && ["raw", "signal", "concrete-raw", "swiss"].indexOf(id) >= 0) return null
            verify(r.responseText.length > 0, id)
            return JSON.parse(r.responseText)
        }
        function wear(theme) {
            for (const k in theme.settings) { if (!(k in saved)) saved[k] = Theme.ts[k]; Theme.ts[k] = theme.settings[k] }
            Theme.tsChanged(); wait(50)
        }
        // what the title fill's nine-slice pictures draw along the bar's bottom, in px
        function bottomEdge(theme) {
            let edge = 0
            const t = theme.palette.title
            for (const l of (t && t.layers) || [])
                if (l.source === "image" && l.params && l.params.fit === 5 && l.params.sliceBottom)
                    edge = Math.max(edge, l.params.sliceBottom / (l.params.scale || 1))
            return edge
        }
        function items() {
            const out = []
            const go = (it) => {
                if (!it || !it.visible) return
                if (it.themeScope === "title.name") out.push(["name", it])
                else if (it.objectName === "titleButton") out.push([it.name, it])
                else if (it.objectName === "textKey") out.push([it.word, it])   // a key drawn as its word
                else if (it.themeScope === "title.account") out.push(["account", it])
                for (const c of it.children) go(c)
            }
            go(title)
            return out
        }
        function rectOf(it) { const p = it.mapToItem(title, 0, 0); return { x: p.x, y: p.y, w: it.width, h: it.height } }

        // the rim a frame drawn round the title (Gel) lays over the bar's top; none maximised
        function rim(theme, maxed) {
            return theme.settings.borderTitle && !maxed ? Number(theme.settings.borderTitleRim || 0) : 0
        }

        function test_centred_on_the_bar_data() {
            return [{ tag: "modern" }, { tag: "hifi" }, { tag: "gel" }, { tag: "raw" }, { tag: "swiss" },
                    { tag: "modern maximised", max: true }, { tag: "hifi maximised", max: true },
                    { tag: "gel maximised", max: true }, { tag: "raw maximised", max: true },
                    { tag: "swiss maximised", max: true }]
        }
        function test_centred_on_the_bar(data) {
            const id = data.tag.split(" ")[0], theme = themeFile(id)
            // themes that do not ship are absent from a shipped tree
            if (!theme) skip(id + " is not in this tree")
            wear(theme)
            Theme.maximized = !!data.max; wait(20)
            try {
                const top = rim(theme, data.max), face = title.height - bottomEdge(theme)
                const mid = (top + face) / 2
                if (id === "gel") compare(title.height, 22, "the bar's own height")
                const got = items()
                verify(got.length >= 8, data.tag + ": the name, the account and six keys")
                for (const [n, it] of got) {
                    const r = rectOf(it)
                    // a heading fitted to the bar: its capitals span the face, top edge to bottom
                    if (n === "name" && it.capH !== undefined) {
                        compare(r.y + it.capTop, top, data.tag + " cap tops on the face's top")
                        compare(r.y + it.capTop + it.capH, face, data.tag + " baseline on the face's bottom")
                        continue
                    }
                    verify(Math.abs(r.y + r.h / 2 - mid) <= 0.5, data.tag + " " + n + " centre " + (r.y + r.h / 2) + ", the face's " + mid)
                    // the account's box is taller than Gel's face; what it draws is not
                    const d = n === "account" ? rectOf(it.children[0]) : r
                    verify(d.y >= top && d.y + d.h <= face, data.tag + " " + n + " spans " + d.y + ".." + (d.y + d.h) + ", the face " + top + ".." + face)
                }
            } finally {
                Theme.maximized = false
            }
        }

        // Hi-Fi's keys keep 2 px of metal above and below them
        function test_hifi_keys_clear_the_metal() {
            const theme = themeFile("hifi")
            wear(theme)
            const face = title.height - bottomEdge(theme)
            for (const [n, it] of items()) {
                if (it.objectName !== "titleButton") continue
                const r = rectOf(it)
                compare(r.y, 2, n + " above")
                compare(face - (r.y + r.h), 2, n + " below")
            }
        }

        // Hi-Fi's close key keeps as much metal beside it as above it; the name sits 6 in
        function test_hifi_sides() {
            wear(themeFile("hifi"))
            let seen = 0
            for (const [n, it] of items()) {
                const r = rectOf(it)
                if (n === "close") { compare(title.width - (r.x + r.w), r.y, "close key's side"); seen++ }
                if (n === "name") { compare(r.x, 6, "name's side"); seen++ }
            }
            compare(seen, 2, "the name and the close key")
        }
    }
}

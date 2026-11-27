import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The depth filter's sets, its theme code and its editor rows.
Item {
    id: root
    width: 320; height: 400

    // the colour picker as FillOptionRows reads it
    QtObject {
        id: editor
        property string sourceMode: "depth"
        property var stOwn: ({})
        property var endEdit: null
        function optionOf(name) {
            const t = Theme.fillOptions(sourceMode)
            for (let i = 0; i < t.length; ++i)
                if (t[i].name === name) return stOwn[name] !== undefined ? parseFloat(stOwn[name]) : t[i].value
            return 0
        }
        // as ColorPicker.setOption: a value already held is not a change
        function setOption(name, v) {
            if (optionOf(name) === Math.round(v)) return
            const o = Object.assign({}, stOwn); o[name] = Math.round(v); stOwn = o
        }
        function tintEnd(name) { return undefined }
        function editEnd(e) { }
    }
    FillOptionRows { id: rows; width: 300; editor: editor }

    TestCase {
        name: "DepthFilter"
        when: windowShown

        function hexes(cs) { return cs.map(c => Qt.color(c).toString()) }
        function test_sets_data() {
            return [
                { tag: "1-bit", own: { mode: 0 }, colours: ["#000000", "#ffffff"] },
                { tag: "CGA 0 low", own: { mode: 1, cga: 0 }, colours: ["#000000", "#00aa00", "#aa0000", "#aa5500"] },
                { tag: "CGA 0 high", own: { mode: 1, cga: 1 }, colours: ["#000000", "#55ff55", "#ff5555", "#ffff55"] },
                { tag: "CGA 1 low", own: { mode: 1, cga: 2 }, colours: ["#000000", "#00aaaa", "#aa00aa", "#aaaaaa"] },
                { tag: "CGA 1 high", own: { mode: 1 }, colours: ["#000000", "#55ffff", "#ff55ff", "#ffffff"] },
                { tag: "Mac 16", own: { mode: 3 }, count: 16, first: "#ffffff", last: "#000000" },
                { tag: "EGA", own: {}, count: 16, first: "#000000", last: "#ffffff" },
                { tag: "3-3-2", own: { mode: 4 }, levels: [8, 8, 4] },
                { tag: "web-safe", own: { mode: 5 }, levels: [6, 6, 6] },
                { tag: "high colour 15", own: { mode: 6 }, levels: [32, 32, 32] },
                { tag: "high colour 16", own: { mode: 7 }, levels: [32, 64, 32] },
                { tag: "custom", own: { mode: 8, r: 1, g: 8, b: 3 }, levels: [2, 256, 8] },
                { tag: "custom default", own: { mode: 8 }, levels: [16, 16, 16] },
                { tag: "custom out of range", own: { mode: 8, r: 0, g: 12, b: 3 }, levels: [2, 256, 8] }
            ]
        }
        function test_sets(data) {
            const s = Theme.depthSet(data.own)
            if (data.levels) { compare(s.levels, data.levels); verify(!s.colours); return }
            verify(!s.levels)
            if (data.colours) compare(hexes(s.colours), data.colours)
            else {
                compare(s.colours.length, data.count)
                compare(Qt.color(s.colours[0]).toString(), data.first)
                compare(Qt.color(s.colours[s.colours.length - 1]).toString(), data.last)
            }
            // the shaders' colours are the set's, sixteen at most
            compare(hexes(Theme.filterColours("depth", data.own)), hexes(s.colours))
            verify(Theme.paletteVecs("depth", { source: "depth", params: data.own }).length === 16)
        }
        // the rung's vectors: x 1 and the levels for a bit depth, x 0 and the match for a palette
        function test_rung_vectors() {
            let p = Theme.filterPars("depth", { source: "depth", params: { mode: 7 } })
            compare([p[0].x, p[1].x, p[1].y, p[1].z], [1, 32, 64, 32])
            p = Theme.filterPars("depth", { source: "depth", params: { mode: 2, match: 2 } })
            compare([p[0].x, p[0].y], [0, 2])
        }

        // every mode, custom bits, CGA palettes and matches survive the code both ways
        function test_code_round_trip() {
            const cases = []
            for (let m = 0; m < 9; ++m) cases.push({ mode: m })
            cases.push({ mode: 1, cga: 0 }, { mode: 1, cga: 2, match: 3 }, { mode: 8, r: 1, g: 8, b: 3 }, { mode: 2, match: 0 })
            for (const own of cases) {
                const entry = { layers: [{ colour: "#1a1a1a" }, { source: "depth", params: own }] }
                const code = Theme.entryToCode(entry), back = Theme.codeToEntry(code)
                verify(back !== null, code)
                compare(Theme.entryToCode(back), code)
                const top = Theme.layersOf(back)[1], o = Theme.styledOf(top).own
                compare(Theme.sourceOf(top), "depth")
                for (const k in own) compare(Math.round(o[k]), own[k], code + " " + k)
                compare(Theme.depthSet(o), Theme.depthSet(own), code)
            }
        }
        // a written code keeps its meaning: depth is filter 0e, its six options a byte each
        function test_known_code() {
            const code = "#1a1a1a+#fffffff0ek6ff006d24dbff"
            const top = Theme.layersOf(Theme.codeToEntry(code))[1], o = Theme.styledOf(top).own
            compare(Theme.sourceOf(top), "depth")
            compare(Theme.depthSet(o).levels, [16, 4, 128])
            compare(Theme.depthMatch(o), 3)
            compare(Theme.entryToCode({ layers: [{ colour: "#1a1a1a" }, { source: "depth", params: { mode: 8, cga: 0, r: 4, g: 2, b: 7, match: 3 } }] }), code)
        }

        // a dither directly under a depth takes the depth's set
        function test_dither_takes_the_depth_set() {
            const d = { source: "dither", params: { levels: 2, pattern: 0 } }
            const ega = Theme.ditherFed(d, { source: "depth", params: { mode: 2, match: 2 } })
            const own = Theme.styledOf(ega).own
            compare(own.set, 1)
            compare(own.match, 2)
            compare(hexes(Theme.filterColours("dither", ega.params)), hexes(Theme.depthSet({ mode: 2 }).colours))
            const lv = Theme.ditherFed(d, { source: "depth", params: { mode: 4 } })
            const p6 = Theme.filterPars("dither", lv)[4]
            compare([p6.y, p6.z, p6.w], [8, 8, 4])
            compare(Theme.styledOf(lv).own.set, 0)
            // only a depth feeds it, and the dither's own params are not changed
            compare(Theme.ditherFed(d, { source: "palette", params: {} }), d)
            compare(Theme.ditherFed(d, null), d)
            compare(d.params.set, undefined)
        }

        // Mode, then Bits R/G/B only for Custom, the CGA palette only for CGA, match only for a palette
        function shownRows() {
            const out = []
            for (const o of Theme.fillOptions("depth")) {
                const r = findChild(rows, "fillOption_" + o.name)
                verify(r !== null, o.name)
                if (r.visible) out.push(o.name)
            }
            return out
        }
        function test_editor_rows() {
            editor.stOwn = ({})
            compare(shownRows(), ["mode", "match"])
            const head = findChild(rows, "fillMenu_mode")
            verify(head !== null && head.visible)
            compare(head.label, "EGA / VGA")
            editor.setOption("mode", 8)
            compare(shownRows(), ["mode", "r", "g", "b"])
            compare(head.label, "custom")
            editor.setOption("mode", 1)
            compare(shownRows(), ["mode", "cga", "match"])
            editor.setOption("mode", 5)
            compare(shownRows(), ["mode"])
            // no hidden row wrote its own value back
            compare(Object.keys(editor.stOwn), ["mode"])
            editor.stOwn = ({})
        }
        // the Mode dropdown opens on its choices, the held one ticked, and a pick sets it
        function test_mode_dropdown() {
            editor.stOwn = ({})
            const head = findChild(rows, "fillMenu_mode")
            mouseClick(head)
            const menu = rows.dropMenu
            verify(menu !== null)
            tryCompare(menu, "visible", true)
            compare(menu.actions.map(a => a.label), Theme.fillOptions("depth")[0].toggle)
            compare(menu.actions.findIndex(a => a.check === true), 2)
            menu.actions[6].act()
            menu.close()
            compare(editor.stOwn.mode, 6)
            compare(head.label, "high colour 15")
            editor.stOwn = ({})
        }
    }
}

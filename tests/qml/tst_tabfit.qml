import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Word tabs short of room: at the window's least width every view tab is shown whole inside the
// bar, its words inside the tab (elided only once the padding is gone); with room, no tab is
// squeezed. The bar's implicit width stays the natural one.
// Run: QML_XHR_ALLOW_FILE_READ=1 QML_IMPORT_PATH=tests/qml/stubs QT_QPA_PLATFORM=offscreen qmltestrunner -input tests/qml/tst_tabfit.qml
// ctest: file reads
Item {
    id: root
    width: 1000; height: 120
    AppTabBar { id: bar; width: 382; ground: false }
    // a tool row as Library's: sort words, then keys held to the right, in a 382 px window
    Item {
        id: tools
        y: 60; width: 366; height: 30
        Row {
            id: sortRow
            spacing: 2
            component Sort: SelectTab {
                id: sortTab
                style: "bracket"; fontSize: 11
                squeeze: sortFit.fit.squeeze
                textRoom: sortFit.roomOf(sortTab)
                width: sortFit.widthOf(sortTab); height: 22
            }
            Sort { label: "Date ↓"; active: true }
            Sort { label: "Title" }
            Sort { label: "Artist" }
            Sort { label: "Duration" }
        }
        Rectangle { id: keys; anchors.right: parent.right; width: 150; height: 22; color: "transparent" }
        WordFit { id: sortFit; strip: sortRow; room: keys.x - sortRow.x - 8; separator: "|"; fontSize: 11 }
    }
    TestCase {
        name: "TabFit"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() {
            for (const k of ["viewTabs", "tabSeparator", "tabPad", "font", "headerGrid"]) delete Theme.ts[k]
            Theme.tsChanged(); Theme.held = false
        }
        function tabs() {
            const out = []
            const walk = (it) => { for (const c of it.children) { if (c.label !== undefined && c.view !== undefined) out.push(c); else walk(c) } }
            walk(bar)
            return out
        }
        function words(t) { for (const c of t.children) if (c.visible && c.text === t.words) return c; return null }
        function setUp(style, sep) {
            Theme.ts.viewTabs = style; Theme.ts.tabSeparator = sep; Theme.ts.tabPad = { left: 6, right: 6 }
            Theme.ts.font = "Liberation Mono"; delete Theme.ts.headerGrid
            Theme.tsChanged()
            for (const t of tabs()) t.available = true   // with a track: all five
            wait(50)
        }
        function check(least) {
            const ts = tabs().filter(t => t.visible)
            compare(ts.length, 5)
            const room = bar.width - Theme.inset("tabs", "right")
            for (const t of ts) {
                const p = t.mapToItem(bar, 0, 0)
                verify(p.x >= 0 && p.x + t.width <= room + 0.5, t.label + " in the bar: " + p.x + " + " + t.width + " of " + room)
                const w = words(t)
                verify(w !== null, t.label + " has words")
                verify(w.x >= -0.5 && w.x + w.width <= t.width + 0.5, t.label + " words inside the tab: " + w.x + " + " + w.width + " of " + t.width + " room " + t.textRoom + " squeeze " + t.squeeze + " implicit " + t.implicitWidth + " text " + w.text)
                if (!least) { compare(t.squeeze, 0); compare(t.textRoom, -1) }
            }
        }
        // the sort words end before the keys, their words inside them; with room none is squeezed
        function test_tool_row_stops_before_its_keys() {
            setUp("bracket", "|")
            const ts = sortRow.children.filter(c => c.label !== undefined)
            const fits = () => {
                const last = ts[ts.length - 1]
                verify(sortRow.x + last.x + last.width <= keys.x - 8 + 0.5, "the words end at " + (sortRow.x + last.x + last.width) + ", the keys start at " + keys.x)
                for (const t of ts) {
                    const w = words(t)
                    verify(w !== null && w.x >= -0.5 && w.x + w.width <= t.width + 0.5, t.label + " words inside")
                }
                // the chosen one keeps its words whole
                compare(ts[0].textRoom, -1)
            }
            tools.width = 366; wait(50)
            fits()
            // room short of the words alone, in whatever face the font falls back to: the others elide
            tools.width = 900; wait(50)
            let bare = sortRow.spacing * (ts.length - 1)
            for (const t of ts) bare += words(t).implicitWidth
            tools.width = (tools.width - keys.x) + 8 + bare - 20; wait(50)
            fits()
            verify(ts.slice(1).some(t => t.textRoom >= 0), "the others give way")
            tools.width = 900; wait(50)
            for (const t of ts) { compare(t.squeeze, 0); compare(t.textRoom, -1) }
        }
        // the drawn words' left and right in the bar: the laid-out (elided) text, where its alignment puts it
        function inkSpan(t) {
            const off = t.horizontalAlignment === Text.AlignHCenter ? (t.width - t.contentWidth) / 2 : 0
            const p = t.mapToItem(bar, off, 0)
            return [p.x, p.x + t.contentWidth]
        }
        function separators() {
            const out = []
            const walk = (it) => { for (const c of it.children) { if (c.objectName === "stripSeparator" && c.visible) out.push(c); walk(c) } }
            walk(bar)
            return out.sort((a, b) => a.mapToItem(bar, 0, 0).x - b.mapToItem(bar, 0, 0).x)
        }
        function test_separators_sit_centred_data() {
            const out = []
            for (const s of [{ style: "underline", sep: "|" }, { style: "button", sep: "/" }, { style: "bracket", sep: "|" }])
                for (const w of [382, 450, 900]) out.push({ tag: s.style + " " + s.sep + " " + w, style: s.style, sep: s.sep, w: w })
            return out
        }
        // every separator has as much air left of it as right, from its glyph to its neighbours' words, at every width
        function test_separators_sit_centred(data) {
            setUp(data.style, data.sep)
            bar.width = data.w; wait(50)
            const ts = tabs().filter(t => t.visible && t.width > 0).sort((a, b) => a.mapToItem(bar, 0, 0).x - b.mapToItem(bar, 0, 0).x)
            const ss = separators()
            compare(ss.length, ts.length - 1)
            for (let i = 0; i < ss.length; ++i) {
                const a = inkSpan(words(ts[i])), b = inkSpan(words(ts[i + 1])), s = inkSpan(ss[i])
                const left = s[0] - a[1], right = b[0] - s[1]
                verify(Math.abs(left - right) <= 1, ts[i].label + " " + data.sep + " " + ts[i + 1].label + ": " + left.toFixed(1) + " left, " + right.toFixed(1) + " right")
                verify(left > 0, ts[i].label + " clear of its separator: " + left.toFixed(1))
            }
        }
        // every built-in, and the shipped theme files with faced tabs, at the least window: no tab
        // past the bar's end, every label inside its tab
        function test_every_theme_at_least_width_data() {
            return ["modern", "gel", "hifi", "raw", "swiss", "brutalissimo", "concrete-raw", "signal"]
                .map(t => ({ tag: t, url: "../../src/qml/themes/" + t + "/theme.json" }))
                .concat(["translucent-aqua", "ninety-five", "curated/95-dream"].map(t => ({ tag: t, url: "../../resources/themes/" + t + ".json" })))
        }
        function test_every_theme_at_least_width(data) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl(data.url), false)
            r.send()
            // themes that do not ship are absent from a shipped tree
            if (!r.responseText && (data.url.indexOf("/resources/themes/") >= 0 || ["raw", "signal", "concrete-raw", "swiss"].indexOf(data.tag) >= 0))
                skip(data.tag + " is not in this tree")
            verify(r.responseText.length > 0, "cannot read " + Qt.resolvedUrl(data.url) + " (QML_XHR_ALLOW_FILE_READ=1?)")
            const settings = JSON.parse(r.responseText).settings || {}, saved = {}
            for (const k in settings) { saved[k] = Theme.ts[k]; Theme.ts[k] = settings[k] }
            for (const k of ["viewTabs", "tabSeparator", "tabPad", "font", "headerGrid"]) if (!(k in settings)) { saved[k] = Theme.ts[k]; delete Theme.ts[k] }
            Theme.tsChanged()
            for (const t of tabs()) t.available = true
            for (const w of [382, 900]) {
                bar.width = w; wait(80)
                const ts = tabs().filter(t => t.visible)
                compare(ts.length, 5)
                // the grid's last cell runs on under the frame's rule
                const end = bar.width + (bar.grid ? bar.rule : -Theme.inset("tabs", "right"))
                for (const t of ts) {
                    const p = t.mapToItem(bar, 0, 0), wd = words(t)
                    verify(p.x + t.width <= end + 0.5, data.tag + " at " + w + ": " + t.label + " ends at " + (p.x + t.width) + " past " + end)
                    verify(wd !== null && wd.x >= -0.5 && wd.x + wd.width <= t.width + 0.5,
                           data.tag + " at " + w + ": " + t.label + " words " + (wd ? wd.x + " + " + wd.width : "none") + " in " + t.width)
                    if (w === 900) { compare(t.squeeze, 0, data.tag + " squeezed with room"); compare(t.textRoom, -1, data.tag + " elided with room") }
                }
                // squeezed, the grid's last cell takes what is left: it ends on the frame's rule, no box of nothing after it
                if (bar.grid && w === 382) {
                    const last = ts[ts.length - 1], q = last.mapToItem(bar, 0, 0)
                    fuzzyCompare(q.x + last.width, end, 1)
                }
            }
            bar.width = 382
            for (const k in saved) { if (saved[k] === undefined) delete Theme.ts[k]; else Theme.ts[k] = saved[k] }
            Theme.tsChanged(); wait(20)
        }
        function test_least_width_shows_every_tab_data() {
            return [{ tag: "underline |", style: "underline", sep: "|" }, { tag: "button /", style: "button", sep: "/" },
                    { tag: "bracket |", style: "bracket", sep: "|" }, { tag: "segment", style: "segment", sep: "none" },
                    { tag: "pill", style: "pill", sep: "none" }, { tag: "filled", style: "filled", sep: "none" }]
        }
        function test_least_width_shows_every_tab(data) {
            setUp(data.style, data.sep)
            bar.width = 382; wait(50)
            verify(bar.implicitWidth > bar.width, "the row is wider than the least window: " + bar.implicitWidth)
            check(true)
            bar.width = 900; wait(50)
            check(false)
            bar.width = 382; wait(50)
            // the natural width does not follow the squeeze
            verify(bar.implicitWidth > bar.width)
        }
    }
}

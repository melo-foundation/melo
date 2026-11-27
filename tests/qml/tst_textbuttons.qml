import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"

// Words that act: an ink's `underline` effect, the chosen tab's weight,
// separators between the tabs and chips of a strip, title-bar and page-tool
// keys drawn as their words, and bar cells that show their word.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_textbuttons.qml
Item {
    id: scene
    width: 900; height: 300

    Item {
        id: scoped
        readonly property string themeScope: "under"
        InkText { id: plain; text: "plain"; ink: "textDim" }
        InkText { id: lined; y: 20; text: "lined"; ink: "textSoft" }
        Icon { id: glyph; y: 40; name: "play"; size: 14; ink: "textSoft" }
        ScrollText { id: scroller; y: 56; width: 100; height: 16; text: "scroll"; ink: "textSoft" }
    }

    SelectTab { id: tab; y: 70; width: 120; height: 26; label: "Library"; style: "underline"; active: true }

    Item {
        id: stripHost
        y: 110; width: 600; height: 30
        readonly property string themeScope: "tabs"
        SegmentTrack { id: seg; strip: sepRow; style: "underline"; separator: "none"
                       readonly property string themeScope: "tabs.track" }
        Row {
            id: sepRow
            Repeater {
                model: ["Home", "Library", "Subscriptions"]
                SelectTab { required property string modelData; label: modelData; style: "underline"
                            width: implicitWidth; height: 26; active: modelData === "Home" }
            }
        }
    }

    TitleBar { id: title; y: 150; width: 900 }
    LayoutToggle { id: toggle; y: 190; themeScope: "home.layout"; layout: "grid" }
    RefreshKey { id: refresh; x: 300; y: 190; themeScope: "home.refresh"; property int clicks: 0; onClicked: ++clicks }

    Component { id: wordC; WordCell {} }
    Component { id: lateC; InkText { text: "late"; ink: "textSoft" } }
    Component { id: lateScrollC; ScrollText { width: 100; height: 16; text: "late"; ink: "textSoft" } }
    Component { id: ownC; InkText { property bool hot: true; text: "own"; ink: "textDim"; font.underline: hot } }
    QtObject {
        id: stubState
        property bool hasTrack: true
        property bool isPlaying: false
        property int repeat: 0
        property bool showPanel: false
        property var currentTrack: null
        property bool radioActive: false
    }

    TestCase {
        name: "TextButtons"
        when: windowShown
        property var original: ({})
        function initTestCase() {
            Function("return this")().PlayerState = stubState
        }
        function init() { original = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const key in Theme.p) delete Theme.p[key]
            Object.assign(Theme.p, original)
            Theme.pChanged()
            for (const k of ["titleButtons", "windowButtons", "windowButtonWords", "toolButtons", "tabSeparator", "chipSeparator", "tabActiveWeight"])
                delete Theme.ts[k]
            Theme.tsChanged()
            wait(20)
        }
        function underline(key, colour) {
            Theme.p["@scoped"] = true
            Theme.p[key] = ({ colour: colour, effect: { kind: "underline" } })
            Theme.pChanged(); wait(20)
        }
        function find(root, pred) {
            if (pred(root)) return root
            for (const c of root.children) { const f = find(c, pred); if (f) return f }
            return null
        }
        function all(root, pred, out) {
            out = out || []
            if (pred(root)) out.push(root)
            for (const c of root.children) all(c, pred, out)
            return out
        }

        // ---- the underline effect ----
        function test_an_ink_without_the_effect_is_not_underlined() {
            verify(!plain.font.underline)
            verify(!lined.font.underline)
        }
        function test_an_ink_with_the_effect_is_underlined_in_its_scope_only() {
            underline("textSoft@under", "#0000ee")
            verify(lined.font.underline, "textSoft@under underlines")
            compare(lined.color, Qt.color("#0000ee"))
            verify(!plain.font.underline, "textDim keeps its plain words")
            verify(!lined.haloOn, "an underline draws no halo")
        }
        function test_a_scrolling_title_is_underlined_too() {
            const words = () => find(scroller, c => c.text === "scroll" && c.font !== undefined && c !== scroller)
            verify(!words().font.underline)
            underline("textSoft@under", "#0000ee")
            verify(words().font.underline)
        }
        // built under an underlined ink, a text starts underlined; a site's own
        // underline stays while its ink's effect moves
        function test_a_text_built_under_an_underline_has_it() {
            underline("textSoft@under", "#0000ee")
            const t = lateC.createObject(scoped)
            verify(t.font.underline)
            const s = lateScrollC.createObject(scoped)
            verify(find(s, c => c.text === "late" && c.font !== undefined && c !== s).font.underline)
            t.destroy(); s.destroy()
        }
        function test_a_sites_own_underline_stays() {
            const t = ownC.createObject(scoped)
            verify(t.font.underline)
            Theme.p["@scoped"] = true
            Theme.p["textDim@under"] = ({ colour: "#0000ee", effect: { kind: "glow", size: 1 } })
            Theme.pChanged(); wait(20)
            verify(t.font.underline, "a glow leaves the site's underline")
            t.hot = false; wait(10)
            verify(!t.font.underline, "the site's binding still drives it")
            t.destroy()
        }
        function test_the_underline_comes_off_with_the_effect() {
            underline("textSoft@under", "#0000ee")
            verify(lined.font.underline)
            Theme.p["textSoft@under"] = "#0000ee"; Theme.pChanged(); wait(20)
            verify(!lined.font.underline)
        }
        function test_a_glyph_takes_no_halo_from_an_underline() {
            underline("textSoft@under", "#0000ee")
            verify(!glyph.haloOn)
        }
        function test_the_underline_codes_and_decodes() {
            const code = Theme.entryToCode({ colour: "#0000ee", effect: { kind: "underline" } })
            const back = Theme.codeToEntry(code)
            compare(back.effect.kind, "underline")
            compare(Theme.entryToCode(back), code)
            compare(Theme.effectOf({ effect: { kind: "underline" } }).kind, "underline")
            compare(Theme.effectStyle(Theme.effectOf({ effect: { kind: "underline" } })), Text.Normal)
        }

        // ---- tabActiveWeight ----
        function label(t) { for (const c of t.children) if (c.text === t.label && c.visible) return c; return null }
        function test_the_chosen_tab_is_medium_unless_the_theme_sets_its_weight() {
            compare(label(tab).font.weight, Theme.weightMedium)
            Theme.ts.tabActiveWeight = 700; Theme.tsChanged(); wait(20)
            compare(label(tab).font.weight, 700)
            tab.active = false; wait(10)
            compare(label(tab).font.weight, Theme.weightBase, "an unchosen tab keeps the base weight")
            tab.active = true
            Theme.ts.tabActiveWeight = 5000; Theme.tsChanged(); wait(20)
            compare(label(tab).font.weight, 900, "clamped")
        }

        // ---- separators ----
        function marks() { return all(seg, c => c.objectName === "stripSeparator") }
        function test_no_separator_builds_nothing() {
            compare(marks().length, 0)
        }
        function test_a_separator_sits_in_each_gap() {
            seg.separator = "|"; wait(20)
            const m = marks()
            compare(m.length, 2, "one between each two tabs")
            const tabs = sepRow.children.filter(c => c.label !== undefined)
            for (let i = 0; i < 2; ++i) {
                compare(m[i].text, "|")
                // midway between the neighbours' drawn words, not their boxes: a box sized for the
                // chosen weight leaves its words air the mark would otherwise count on one side only
                const mid = seg.mapFromItem(sepRow, (tabs[i].x + tabs[i].inkRight + tabs[i + 1].x + tabs[i + 1].inkLeft) / 2, 0).x
                fuzzyCompare(m[i].x + m[i].width / 2, mid, 1)
            }
            seg.separator = "/"; wait(20)
            compare(marks()[0].text, "/")
            seg.separator = "none"; wait(20)
            compare(marks().length, 0)
        }
        // a relayout moves the marks; it does not build them again
        function test_a_relayout_moves_the_same_separators() {
            seg.separator = "|"; wait(20)
            const first = marks()[0], x0 = first.x
            const tabs = sepRow.children.filter(c => c.label !== undefined)
            tabs[0].width = tabs[0].implicitWidth + 40; wait(20)
            verify(marks()[0] === first, "the same mark")
            // its words move half the 40 (centred in it), the next tab's the whole 40: the mark goes midway
            fuzzyCompare(first.x, x0 + 30, 1)
            tabs[0].width = Qt.binding(() => tabs[0].implicitWidth)
            seg.separator = "none"
        }
        // a hidden tab takes no mark: one sits between its neighbours
        function test_a_hidden_tab_takes_no_separator() {
            seg.separator = "|"; wait(20)
            const tabs = sepRow.children.filter(c => c.label !== undefined)
            tabs[1].visible = false; wait(20)
            const shown = marks().filter(m => m.visible)
            compare(shown.length, 1)
            const mid = seg.mapFromItem(sepRow, (tabs[0].x + tabs[0].width + tabs[2].x) / 2, 0).x
            fuzzyCompare(shown[0].x + shown[0].width / 2, mid, 1)
            tabs[1].visible = true; wait(20)
            compare(marks().filter(m => m.visible).length, 2)
            seg.separator = "none"
        }
        function test_a_separator_takes_dim_ink_in_the_tracks_scope() {
            Theme.p["@scoped"] = true
            Theme.p["textDim@tabs"] = "#0000ee"
            Theme.p["textDim@tabs.track"] = "#111111"
            Theme.pChanged()
            seg.separator = "|"; wait(20)
            compare(marks()[0].ink, "textDim")
            compare(marks()[0].color, Qt.color("#111111"))
            seg.separator = "none"
        }
        function test_a_segment_track_still_draws_its_pill() {
            seg.style = "segment"; wait(20)
            verify(seg.visible)
            seg.style = "underline"; wait(20)
            verify(!seg.visible, "no separator, no segment: nothing shown")
            seg.separator = "|"; wait(20)
            verify(seg.visible)
            for (const c of seg.children) if (c.role !== undefined) verify(!c.visible, "the track's faces stay hidden")
            seg.separator = "none"
        }

        // ---- title-bar keys as words ----
        function words(root) { return all(root, c => c.objectName === "textKey") }
        function glyphs(root) { return all(root, c => c.objectName === "titleButton" && c.visible) }
        function test_title_keys_are_glyphs_by_default() {
            compare(words(title).length, 0)
            verify(glyphs(title).length >= 5)
        }
        function test_text_title_keys_show_their_words_and_window_keys_follow() {
            Theme.ts.titleButtons = "text"; Theme.tsChanged(); wait(30)
            const w = words(title).map(k => k.word)
            verify(w.indexOf("search") >= 0 && w.indexOf("settings") >= 0, w.join(","))
            verify(w.indexOf("close") >= 0 && w.indexOf("minimise") >= 0, "window keys follow titleButtons: " + w.join(","))
            compare(glyphs(title).length, 0)
        }
        // windowButtonWords: unset, the default words; set, the theme's; maximised, the restore word
        function test_window_key_words() {
            Theme.ts.windowButtons = "text"; Theme.tsChanged(); wait(30)
            let w = words(title).map(k => k.word)
            verify(w.indexOf("minimise") >= 0 && w.indexOf("maximise") >= 0 && w.indexOf("close") >= 0, w.join(","))
            Theme.ts.windowButtonWords = ({ minimize: "[_]", maximize: "[□]", restore: "[=]", close: "[x]" }); Theme.tsChanged(); wait(30)
            w = words(title).map(k => k.word)
            verify(w.indexOf("[_]") >= 0 && w.indexOf("[□]") >= 0 && w.indexOf("[x]") >= 0, w.join(","))
            compare(w.indexOf("minimise"), -1)
            // maximised, the key is restore (TitleBar picks the glyph from the window)
            const mx = all(title, c => c.a11yName !== undefined && c.glyph === "maximize")[0]
            mx.glyph = "restore"; wait(30)
            w = words(title).map(k => k.word)
            verify(w.indexOf("[=]") >= 0 && w.indexOf("[□]") < 0, "maximised: " + w.join(","))
            mx.glyph = "maximize"
            Theme.ts.windowButtonWords = ({ close: "[x]" }); Theme.tsChanged(); wait(30)
            w = words(title).map(k => k.word)
            verify(w.indexOf("[x]") >= 0 && w.indexOf("minimise") >= 0, "an entry left out keeps its word: " + w.join(","))
            delete Theme.ts.windowButtonWords
        }
        function test_window_keys_take_their_own_style() {
            Theme.ts.titleButtons = "text"; Theme.ts.windowButtons = "button"; Theme.tsChanged(); wait(30)
            const w = words(title).map(k => k.word)
            verify(w.indexOf("search") >= 0, w.join(","))
            compare(w.indexOf("close"), -1, "close keeps its glyph")
            const g = glyphs(title)
            compare(g.length, 3, "minimise, maximise, close")
            for (const b of g) verify(b.framed)
        }
        function test_a_text_key_is_as_wide_as_its_word_and_bold_when_on() {
            Theme.ts.titleButtons = "text"; Theme.tsChanged(); wait(30)
            const k = words(title).filter(x => x.word === "settings")[0]
            verify(k.parent.width >= k.implicitWidth - 0.5 && k.implicitWidth > 20, "settings is " + k.implicitWidth)
            compare(k.label.font.weight, Theme.weightBase)
            const tb = k.parent.parent
            tb.active = true; wait(10)
            compare(k.label.font.weight, Theme.weightBold)
            compare(k.ink, "highlight", "on: the bare glyph's ink")
            const w = k.implicitWidth
            tb.active = false; wait(10)
            compare(k.implicitWidth, w, "choosing it moves nothing")
        }
        function test_a_held_text_key_stays_put_unless_the_theme_sinks() {
            Theme.ts.titleButtons = "text"; Theme.tsChanged(); wait(30)
            const k = words(title).filter(x => x.word === "search")[0]
            const x0 = k.label.mapToItem(scene, 0, 0).x
            mousePress(k.parent, k.parent.width / 2, k.parent.height / 2); wait(10)
            compare(k.label.mapToItem(scene, 0, 0).x, x0)
            mouseRelease(k.parent, k.parent.width / 2, k.parent.height / 2)
        }

        // ---- the layout toggle as words ----
        function test_text_tools_show_their_words_with_no_face() {
            compare(words(toggle).length, 0)
            Theme.ts.toolButtons = "text"; Theme.tsChanged(); wait(30)
            const w = words(toggle)
            compare(w.map(k => k.word).join(" "), "list grid compact")
            for (const k of w) compare(k.parent.parent.role, "", "no face")
            compare(w[1].active, true)
            compare(w[1].ink, "highlight", "on: the bare glyph's ink")
            compare(w[1].label.font.weight, Theme.weightBold)
            compare(w[0].ink, "textDim")
            mouseMove(w[0].parent, 2, 2); wait(20)
            compare(w[0].ink, "textSoft")
            mouseMove(scene, 890, 290)
        }

        // a page's refresh: the round glyph, or its word beside the layout words
        function test_refresh_takes_tool_words() {
            const glyph = find(refresh, it => it.label === "↻")
            verify(glyph && glyph.visible)
            compare(words(refresh).length, 0)
            Theme.ts.toolButtons = "text"; Theme.tsChanged(); wait(30)
            verify(!glyph.visible)
            const w = words(refresh)
            compare(w.length, 1)
            compare(w[0].word, "refresh")
            compare(w[0].ink, "textDim")
            compare(refresh.height, words(toggle)[0].parent.parent.height, "as tall as the layout words")
            compare(refresh.width, w[0].implicitWidth, "as wide as its word")
            compare(w[0].parent.themeScope, "home.refresh")
            mouseMove(scene, 890, 290); wait(10)
            mouseMove(w[0].parent, 4, 4); wait(20)
            compare(w[0].ink, "textSoft")
            refresh.clicks = 0
            mouseClick(w[0])
            compare(refresh.clicks, 1)
            refresh.on = false; wait(20)
            compare(w[0].ink, "textFaint")
            mouseClick(w[0])
            compare(refresh.clicks, 1, "off: no refresh")
            refresh.on = true
            mouseMove(scene, 890, 290)
        }

        // ---- word cells ----
        function host(type, doc, bar) {
            return { type: type, doc: Object.assign({ type: type, show: "word" }, doc || {}), bar: bar || null,
                     inkOr: (d) => d, fmt: (v) => "" }
        }
        function test_a_play_word_follows_playback() {
            const c = wordC.createObject(scene, { host: host("play") })
            compare(c.word, "play")
            stubState.isPlaying = true; wait(10)
            compare(c.word, "pause")
            stubState.isPlaying = false
            c.destroy()
        }
        function test_transport_and_button_words() {
            const want = { prev: "prev", next: "next" }
            for (const t in want) { const c = wordC.createObject(scene, { host: host(t) }); compare(c.word, want[t]); c.destroy() }
            const bar = { miniActive: false, eqActive: false, visAllowed: true }
            const ids = { eq: "eq", queue: "queue", mini: "mini", shuffle: "shuffle", repeat: "repeat", lyrics: "lyrics" }
            for (const id in ids) {
                const c = wordC.createObject(scene, { host: host("button", { id: id }, bar) })
                compare(c.word, ids[id]); c.destroy()
            }
            const m = wordC.createObject(scene, { host: host("button", { id: "mini" }, { miniActive: true }) })
            compare(m.word, "main", "the mini player's key goes back to the main window")
            m.destroy()
        }
        function test_a_word_cell_takes_the_glyphs_inks() {
            const c = wordC.createObject(scene, { host: host("next") })
            compare(c.ink, "control")
            mouseMove(c, 2, 2); wait(20)
            compare(c.ink, "controlHover")
            mouseMove(scene, 890, 290); wait(10)
            c.destroy()
        }
    }
}

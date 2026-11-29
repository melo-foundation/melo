import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"

// The type ramp: size steps move fs() literals by bucket, element steps set an
// element's size, line, weight, tracking and case; unset, every text keeps its literal size.
// Run: QML_IMPORT_PATH=tests/qml/stubs QT_QPA_PLATFORM=offscreen qmltestrunner -input tests/qml/tst_typeramp.qml
// ctest: melo stubs
Item {
    id: root
    width: 600; height: 400

    MediaTile { id: tile; width: 160; title_: "A title"; meta_: "meta"; duration: 61 }
    PushButton { id: btn; x: 200; label: "Button" }
    SelectTab { id: tab12; x: 400; label: "Tab" }
    ScrollText { id: twinHost; x: 0; y: 300; width: 200; text: "Twin"; ink: "text"; step: Theme.typeOn ? "rowTitle@13" : ""
                 font { pixelSize: Theme.fs(13, "rowTitle"); family: Theme.fontFamily } }
    Component { id: tileC; MediaTile { width: 160; title_: "Late"; meta_: "meta" } }
    // stepped text first laid out empty, then given words: the shape of a card coming out of loading
    Component {
        id: steppedRowsC
        Item {
            width: 600; height: 400
            property alias rows: rows
            Repeater {
                id: rows
                model: 48
                ScrollText { required property int index; y: index * 8; width: 40 + index * 8; lineHeight: 1.1
                             step: "cardMeta@9"; font { pixelSize: 40; family: Theme.fontFamily } }
            }
        }
    }
    Component {
        id: steppedGridC
        GridView {
            width: 600; height: 400
            cellWidth: 200; cellHeight: 20
            reuseItems: true
            model: ListModel {}
            delegate: ScrollText {
                required property int index
                required property string words
                width: 40 + (index % 48) * 4; height: 20; lineHeight: 1.1
                text: words
                step: "cardMeta@9"; font { pixelSize: 40; family: Theme.fontFamily }
            }
        }
    }
    TimesCell {
        id: times; x: 300
        host: ({ type: "time", doc: ({}), fmt: s => "0:00", inkOr: k => k })
    }

    TestCase {
        name: "TypeRamp"
        when: windowShown
        // every literal fs() is called with (the census), and the computed sizes' values
        readonly property var literals: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 30, 44]

        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() {
            for (const k of ["typeRamp", "fontWeight", "uiScale", "fontScale", "tabularFigures"]) delete Theme.ts[k]
            Theme.tsChanged(); wait(20)
        }
        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }

        function texts() {
            let block = null
            for (const c of tile.children) if (c.live !== undefined) block = c
            return block.children[0].children   // title, meta
        }
        // the Text a SkeletonText draws through
        function inner(st) {
            for (const c of st.children) if (c.scrollX !== undefined)
                for (const d of c.children) if (d.lineHeightMode !== undefined && d.text !== undefined) return d
            return null
        }
        function btnLabel() { for (const c of btn.children) if (c.objectName === "btnLabel") return c; return null }
        function timesLabel() { for (const c of times.children) if (c.font !== undefined) return c; return null }

        function inkChild(item) { for (const c of item.children) if (c.step !== undefined) return c; return null }
        function find(item, pred) {
            if (pred(item)) return item
            for (const c of item.children) { const f = find(c, pred); if (f) return f }
            return null
        }
        function em() { return Theme.fmCur.height / Theme.fmCur.font.pixelSize }

        function test_unset_every_literal_draws_as_today() {
            for (const n of literals) compare(Theme.fs(n), Math.round(n), "fs(" + n + ")")
            set("uiScale", 1.25); set("fontScale", 1.1)
            for (const n of literals) {
                compare(Theme.fs(n), Math.round(n * 1.25 * 1.1), "fs(" + n + ") scaled")
                compare(Theme.fs(n, "cardTitle"), Math.round(n * 1.25 * 1.1), "an unset element step")
            }
        }

        function test_unset_the_card_text_is_today() {
            const [t, m] = texts()
            const ti = inner(t), mi = inner(m)
            compare(ti.lineHeightMode, Text.ProportionalHeight)
            compare(ti.lineHeight, 0.95)
            compare(ti.font.weight, Theme.weightMedium)
            compare(ti.font.capitalization, Font.MixedCase)
            compare(mi.font.letterSpacing, 0)
            compare(mi.font.weight, Font.Normal)
            compare(GridUi.captionDelta, 0)
            compare(GridUi.captionBand, Theme.sp(53))
        }

        function test_a_size_step_moves_its_bucket() {
            set("typeRamp", { body: { size: 14 } })
            compare(Theme.fs(12), 14)
            compare(Theme.fs(13), 15)
            compare(Theme.fs(11), 11, "small is another step")
            compare(Theme.fs(14), 14, "bodyLarge is another step")
        }

        function test_buckets_cover_every_literal() {
            const want = { 9: "caption", 10: "caption", 11: "small", 12: "body", 13: "body", 14: "bodyLarge",
                           15: "bodyLarge", 16: "subtitle", 17: "subtitle", 18: "subtitle", 19: "subtitle",
                           20: "title", 22: "title", 24: "title", 26: "title", 30: "display", 44: "display" }
            for (const n of literals) compare(Theme.typeBuckets[Theme.bucketOf(n)][0], want[n], "bucket of " + n)
        }

        function test_an_element_size_wins_over_the_literal() {
            set("typeRamp", { rowTitle: { size: 15 }, body: { size: 20 } })
            compare(Theme.fs(13, "rowTitle"), 15)
            compare(Theme.fs(13), 21, "an untagged site follows its bucket")
        }

        function test_an_element_takes_its_buckets_fields() {
            set("typeRamp", { body: { weight: 700 } })
            compare(Theme.step("rowTitle").weight, 700, "13 is body")
            compare(Theme.step("cardTitle").weight, 0, "10 is caption")
            compare(Theme.fw(500, "rowTitle"), 700)
            compare(Theme.fw(500, "cardTitle"), 500)
        }

        function test_card_title_takes_weight_and_line() {
            set("typeRamp", { cardTitle: { weight: 600, line: 20 } })
            const ti = inner(texts()[0])
            compare(ti.font.weight, 600)
            compare(ti.lineHeightMode, Text.FixedHeight)
            // drawn at 2x: 20px at the step's 10px is 40 at 20
            compare(ti.font.pixelSize, 20)
            compare(ti.lineHeight, 40)
            const em = Theme.fmCur.height / Theme.fmCur.font.pixelSize
            compare(GridUi.captionDelta, Math.round(2 * (20 - 0.95 * em * 10)))
            compare(GridUi.captionBand, Theme.sp(53) + GridUi.captionDelta)
        }

        // card meta sets no weight of its own: the step's reaches it, and clears with the ramp
        function test_card_meta_takes_the_step_weight() {
            set("typeRamp", { cardMeta: { weight: 700 } })
            compare(inner(texts()[1]).font.weight, 700)
            cleanup()
            compare(inner(texts()[1]).font.weight, Font.Normal)
            compare(texts()[1].step, "", "an unset ramp names no step")
        }

        // a size-only ramp grows the card's text, and the caption band with it
        function test_a_size_only_ramp_grows_the_caption_band() {
            compare(GridUi.captionDelta, 0)
            set("typeRamp", { caption: { size: 13 } })
            const e = em()
            const want = Math.round(2 * (0.95 * e * 13 - 0.95 * e * 10) + (e * 12 - e * 9))
            verify(want > 0)
            compare(GridUi.captionDelta, want)
            set("typeRamp", { cardTitle: { size: 14 } })
            compare(GridUi.captionDelta, Math.round(2 * (0.95 * e * 14 - 0.95 * e * 10)))
            set("typeRamp", { body: { size: 12 } })
            compare(GridUi.captionDelta, 0, "a ramp that leaves the card's steps alone adds nothing")
        }

        // one element at two literals takes each literal's bucket
        function test_an_element_takes_its_sites_bucket() {
            set("typeRamp", { body: { tracking: 1, weight: 600 } })
            compare(Theme.step("label@12").tracking, 1, "12 is body")
            compare(Theme.step("label@11").tracking, 0, "11 is small")
            compare(Theme.fw(400, "label@12"), 600)
            compare(Theme.fw(400, "label@11"), 400)
            // PushButton draws its label at 11, a tab at 12
            tryCompare(btnLabel().font, "letterSpacing", 0)
            const t = inkChild(tab12)
            tryCompare(t.font, "letterSpacing", 1)
            compare(t.font.weight, 600)
        }

        // a styled ink draws through a twin, which takes the step's fixed line
        function test_a_twin_takes_the_steps_line() {
            set("typeRamp", { rowTitle: { line: 24 } })
            Theme.p.text = ({ colour: "#3060ff", source: "opal", params: ({ speed: 0 }) })
            Theme.pChanged()
            try {
                verify(twinHost.twinPart !== null)
                compare(twinHost.labelLineMode, Text.FixedHeight)
                compare(twinHost.labelLineHeight, 24)
                const tw = find(twinHost, o => o !== twinHost && o.kind !== undefined && o.lineHeightMode !== undefined)
                verify(tw !== null, "the styled twin")
                compare(tw.lineHeightMode, Text.FixedHeight)
                compare(tw.lineHeight, 24)
            } finally {
                delete Theme.p.text
                Theme.pChanged()
            }
        }

        // a card built while a ramp is set takes its steps at once
        function test_a_tile_built_under_a_ramp() {
            set("typeRamp", { cardTitle: { line: 20, "case": "upper" }, cardMeta: { tracking: 1 } })
            const late = createTemporaryObject(tileC, root)
            let block = null
            for (const c of late.children) if (c.live !== undefined) block = c
            const [t, m] = block.children[0].children
            compare(inner(t).lineHeightMode, Text.FixedHeight)
            compare(inner(t).lineHeight, 40)
            compare(inner(t).font.capitalization, Font.AllUppercase)
            tryCompare(inner(m).font, "letterSpacing", 2)
        }

        function test_case_upper_sets_capitalization() {
            set("typeRamp", { cardTitle: { "case": "upper" }, label: { "case": "smallcaps" } })
            compare(inner(texts()[0]).font.capitalization, Font.AllUppercase)
            compare(btnLabel().font.capitalization, Font.SmallCaps)
            compare(inner(texts()[1]).font.capitalization, Font.MixedCase)
        }

        function test_tracking_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            set("typeRamp", { cardMeta: { tracking: 1 }, label: { tracking: -0.5 } })
            // 1px at the step's 9px, drawn at 18
            tryCompare(inner(texts()[1]).font, "letterSpacing", 2)
            tryCompare(btnLabel().font, "letterSpacing", -0.5)
            set("typeRamp", { cardMeta: { tracking: 2 } })
            tryCompare(inner(texts()[1]).font, "letterSpacing", 4)
            cleanup()
            tryCompare(inner(texts()[1]).font, "letterSpacing", 0)
        }

        // Tracking follows the font size, not fontInfo: fontInfo changes inside Qt's own layout,
        // and a binding on it re-lays the Text there, which crashes unpatched Qt 6.12 (positionInlineImages)
        function test_tracking_set_when_text_arrives() {
            failOnWarning(/Binding loop/)
            set("typeRamp", { cardMeta: { tracking: 2 } })
            const box = createTemporaryObject(steppedRowsC, root)
            wait(20)
            for (let i = 0; i < box.rows.count; ++i) box.rows.itemAt(i).text = "ABCDE"
            wait(20)
            for (let i = 0; i < box.rows.count; ++i)
                fuzzyCompare(box.rows.itemAt(i).font.letterSpacing, 2 * 40 / 9, 0.05, "row " + i)
        }
        function test_tracking_on_reused_delegates() {
            set("typeRamp", { cardMeta: { tracking: 2 } })
            const g = createTemporaryObject(steppedGridC, root)
            for (let i = 0; i < 400; ++i) g.model.append({ words: "" })
            wait(20)
            for (let y = 0; y < 2000; y += 120) { g.contentY = y; wait(10) }
            for (let pass = 0; pass < 3; ++pass) {
                for (let i = 0; i < 400; ++i) g.model.setProperty(i, "words", pass % 2 ? "" : "ABCDE")
                for (let y = 2000; y >= 0; y -= 120) { g.contentY = y; wait(10) }
            }
            let n = 0
            for (const c of g.contentItem.children)
                if (c.step === "cardMeta@9" && c.visible) { fuzzyCompare(c.font.letterSpacing, 2 * 40 / 9, 0.05); ++n }
            verify(n > 20)
        }

        function test_values_are_clamped() {
            set("typeRamp", { rowTitle: { size: 400, line: -4, weight: 1200, tracking: 9, "case": "loud" } })
            const s = Theme.step("rowTitle")
            compare(s.own, 120); compare(s.line, 0); compare(s.weight, 900); compare(s.tracking, 4)
            compare(s.caps, Font.MixedCase)
        }

        function test_font_weight_takes_100_to_900() {
            set("fontWeight", 900)
            compare(Theme.weightBase, 900)
            set("fontWeight", 100)
            compare(Theme.weightBase, 100)
            set("fontWeight", 950)
            compare(Theme.weightBase, 900)
        }

        function test_tabular_figures_on_time_cells_only() {
            compare(Object.keys(timesLabel().font.features).length, 0)
            set("tabularFigures", true)
            compare(timesLabel().font.features["tnum"], 1)
            compare(btnLabel().font.features["tnum"], undefined)
            compare(inner(texts()[0]).font.features["tnum"], undefined)
        }
        // upper case changes only letters that have case: CJK and emoji draw as they do
        // unchanged, through the same font fallback
        function test_upper_case_leaves_uncased_scripts() {
            const capped = createTemporaryQmlObject('import QtQuick; Text { font.pixelSize: 20; font.capitalization: Font.AllUppercase }', root)
            const plain = createTemporaryQmlObject('import QtQuick; Text { font.pixelSize: 20 }', root)
            for (const s of [["夜の光 night", "夜の光 NIGHT"], ["안녕 seoul", "안녕 SEOUL"], ["\u{1F1F3}\u200c\u{1F1EE} glow", "\u{1F1F3}\u200c\u{1F1EE} GLOW"]]) {
                capped.font.family = Theme.fontFamily; plain.font.family = Theme.fontFamily
                capped.text = s[0]; plain.text = s[1]
                verify(capped.implicitWidth > 0)
                fuzzyCompare(capped.implicitWidth, plain.implicitWidth, 0.5, s[0])
            }
            set("typeRamp", ({ cardTitle: { "case": "upper" } }))
            tile.title_ = "夜の光"
            wait(20)
            compare(inner(texts()[0]).text, "夜の光")
            tile.title_ = "A title"
        }
        // barTime: a time cell's size, weight and case; unset, its own
        function test_time_cells_take_the_bar_time_step() {
            const t = timesLabel(), px = t.font.pixelSize, w = t.font.weight
            set("typeRamp", ({ barTime: { size: 20, weight: 800, "case": "upper" } }))
            compare(t.font.pixelSize, Theme.fs(20))
            compare(t.font.weight, 800)
            compare(t.font.capitalization, Font.AllUppercase)
            set("typeRamp", ({ label: { weight: 700 } }))
            compare(t.font.pixelSize, px)
            compare(t.font.weight, w)
        }
    }
}

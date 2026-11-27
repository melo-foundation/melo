import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"

// cardGap, edgeMerge, mediaFilter and pageTitle: unset, every grid, strip and picture is as before;
// set, cards and strips overlap by their ::edge width and pictures go through the filtered decode.
// Run: QML_IMPORT_PATH=tests/qml/stubs QT_QPA_PLATFORM=offscreen qmltestrunner -input tests/qml/tst_mergededges.qml
// ctest: melo stubs
Item {
    id: root
    width: 600; height: 400
    Item {
        id: cell
        width: 168; height: 160
        MediaTile { id: tile; anchors.fill: parent; title_: "A title"; meta_: "meta"
                    anchors.leftMargin: Theme.cardPadL; anchors.rightMargin: Theme.cardPadR
                    anchors.bottomMargin: Theme.cardPadB }
    }

    TestCase {
        name: "MergedEdges"
        when: windowShown
        property var pBefore: ({})
        function initTestCase() { Theme.held = true; pBefore = Object.assign({}, Theme.p) }
        function cleanupTestCase() { cleanup(); Theme.held = false }
        function cleanup() {
            for (const k of ["cardGap", "edgeMerge", "artTone", "pageTitle", "badgePlace", "badgeInset", "headerGrid", "chipSeparator", "artDark", "artLight",
                             "mediaFilter", "mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer"]) delete Theme.ts[k]
            Theme.tsChanged()
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, pBefore)
            Theme.pChanged(); wait(20)
        }
        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function edges(w) {
            Theme.p["@parts"] = true
            Theme.p["card::edge"] = ({ colour: "#000000", width: w })
            Theme.p["tabFace::edge"] = ({ colour: "#000000", width: w })
            Theme.pChanged(); wait(20)
        }
        function items(o) { let n = 1; for (const c of o.children) n += items(c); return n }

        function test_unset_is_each_grids_own() {
            compare(Theme.cardGap, -1)
            compare(Theme.cardPadL, Theme.gap(4)); compare(Theme.cardPadR, Theme.gap(4)); compare(Theme.cardPadB, Theme.gap(8))
            compare(Theme.cardSpace(7), 7)
            edges(3)
            compare(Theme.stripGap(0, "tabFace"), 0, "no merge without edgeMerge")
            compare(Theme.chipGap(6), 6)
            compare(Theme.pageTitle, false)
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/http://a/b.jpg")
            compare(GridUi.art("file:///a.jpg"), "file:///a.jpg")
            compare(GridUi.tone("http://a/b.jpg"), "http://a/b.jpg")
        }
        function test_card_gap_splits_across_and_down() {
            set("cardGap", 6)
            compare(Theme.cardPadL, 3); compare(Theme.cardPadR, 3); compare(Theme.cardPadB, 6)
            compare(Theme.cardSpace(7), 6)
            set("cardGap", 5)
            compare(Theme.cardPadL + Theme.cardPadR, 5)
            set("cardGap", -4)
            compare(Theme.cardPadL, Theme.gap(4), "below 0 is the grid's own")
        }
        function test_merged_cards_overlap_by_their_edge() {
            edges(3)
            set("cardGap", 0)
            compare(Theme.cardPadR, 0, "no merge without edgeMerge")
            set("edgeMerge", true)
            compare(Theme.cardPadL, 0); compare(Theme.cardPadR, -3); compare(Theme.cardPadB, -3)
            compare(Theme.cardSpace(8), -3)
            compare(tile.width, cell.width + 3, "the card reaches over its neighbour's edge")
            set("cardGap", 2)
            compare(Theme.cardPadR, 1, "a gap keeps the edges apart")
        }
        function test_merged_strips_share_their_rule() {
            edges(3)
            set("edgeMerge", true)
            compare(Theme.stripGap(0, "tabFace"), -3)
            compare(Theme.stripGap(4, "tabFace"), 4, "a gap keeps the edges apart")
            compare(Theme.chipGap(6), -3)
            set("chipSeparator", "/")
            compare(Theme.chipGap(6), 6, "a separator keeps the chips apart")
        }
        function test_grey_art_goes_through_the_filtered_decode() {
            set("mediaFilter", { layers: [{ source: "grey" }] })
            const code = Theme.mediaArtCode
            compare(code, "5:1:0:0:0:0:0:0:0:0")
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/mf/" + code + "/http://a/b.jpg")
            compare(GridUi.art("file:///a.jpg"), "image://thumb/mf/" + code + "/file:///a.jpg")
            compare(GridUi.tone("http://a/b.jpg"), "image://thumb/mf/" + code + "/http://a/b.jpg")
            compare(GridUi.art(""), "")
            set("mediaFilter", { layers: [] })
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/http://a/b.jpg")
            compare(GridUi.tone("http://a/b.jpg"), "http://a/b.jpg")
        }
        // tint: the lightness between two roles, the darker first, both in the url the cache keys on
        function test_tint_carries_its_two_colours() {
            set("mediaFilter", { layers: [{ source: "tint", params: { dark: "window", light: "text" } }] })
            const f = Theme.mediaArtCode.split(":").map(Number)
            compare(f[0], 12)
            verify(f[2] + f[3] + f[4] <= f[6] + f[7] + f[8], "the darker end first: " + Theme.mediaArtCode)
        }
        // a tint's two roles are in its entry code: two tints, two codes, and each reads back
        function test_a_tints_code_carries_its_roles() {
            const tint = (d, l) => ({ layers: ["#1a1a1a", { source: "tint", params: { dark: d, light: l } }] })
            const a = Theme.entryToCode(tint("text", "window")), b = Theme.entryToCode(tint("accent", "page"))
            verify(a !== b, a + " / " + b)
            verify(a.endsWith("f0ck20003"), a)
            const back = Theme.layersOf(Theme.codeToEntry(b))[1]
            compare(back.source, "tint")
            compare(Theme.tintEnds(back.params)[0].toString(), Theme.tintEnds({ dark: "accent", light: "page" })[0].toString())
            const p = Theme.codeToEntry(b).layers[1].params
            compare(p.dark, "accent"); compare(p.light, "page")
        }
        // an older artTone reads as its one layer
        function test_art_tone_reads_as_a_layer() {
            set("artTone", "grey")
            compare(Theme.mediaArtCode, "5:1:0:0:0:0:0:0:0:0")
            set("artTone", "tint")
            compare(Theme.mediaArtCode.split(":")[0], "12")
            set("artTone", "colour")
            compare(Theme.mediaArtCode, "")
        }
        // `on` picks the targets; a target's own stack replaces the shared one; only filters count
        function test_targets_take_the_shared_stack_or_their_own() {
            set("mediaFilter", { layers: [{ source: "grey" }, "#ff0000", { source: "invert", opacity: 0.5 }] })
            compare(Theme.mediaLayers("art").length, 2, "a colour is not a filter")
            compare(Theme.mediaChannelsCode, Theme.mediaArtCode)
            compare(Theme.mediaVideoCode, Theme.mediaArtCode)
            compare(Theme.mediaVisualizerCode, Theme.mediaArtCode, "the visualizer is a default target")
            compare(Theme.mediaArtCode.split(";")[1].split(":").slice(0, 2).join(":"), "4:0.5")
            set("mediaFilter", { layers: [{ source: "grey" }], on: ["video"] })
            compare(Theme.mediaArtCode, "")
            compare(Theme.mediaVideoCode, "5:1:0:0:0:0:0:0:0:0")
            set("mediaFilterArt", { layers: [{ source: "pixelate", params: { size: 12 } }] })
            compare(Theme.mediaArtCode.split(":").slice(0, 3).join(":"), "1:1:12")
            set("mediaFilterVideo", { layers: [] })
            compare(Theme.mediaVideoCode, "", "an empty own stack is none")
            compare(GridUi.channel("//yt3.ggpht.com/a"), "image://thumb/https://yt3.ggpht.com/a")
        }
        // badgeInset: px from the picture's visible corner, inside a ruled grid's rules; 0 is flush on them
        function test_badge_inset_moves_the_badge() {
            tile.duration = 61; wait(20)
            const badge = findChild(tile, "durationBadge")
            const bottom = () => badge.parent.height - badge.y - badge.height
            set("badgePlace", "left")
            compare(badge.x, Theme.gap(4)); compare(bottom(), Theme.gap(4))
            set("badgeInset", 10)
            compare(badge.x, Theme.gap(10)); compare(bottom(), Theme.gap(10))
            set("headerGrid", true)
            verify(Theme.gridRule > 0)
            set("badgeInset", 0)
            compare(badge.x, Theme.gridRule); compare(bottom(), Theme.gridRule)
            set("badgePlace", "right")
            compare(badge.parent.width - badge.x - badge.width, Theme.gridRule)
        }
        // badgePlace: the duration badge in the picture's bottom left corner; unset, the right
        function test_the_badge_takes_its_corner() {
            tile.duration = 61; wait(20)
            const badge = findChild(tile, "durationBadge")
            verify(badge)
            compare(badge.x + badge.width + Theme.gap(4), badge.parent.width)
            const w = badge.width
            set("badgePlace", "left")
            compare(badge.x, Theme.gap(4))
            compare(badge.width, w, "a live switch keeps the badge its own width")
            set("badgePlace", "right")
            compare(badge.x + badge.width + Theme.gap(4), badge.parent.width)
            compare(badge.width, w)
            // caption: no badge, the duration ends the meta line
            set("badgePlace", "caption")
            verify(!badge.visible)
            verify(String(findChild(tile, "cardMeta").text).indexOf("1:01") >= 0, findChild(tile, "cardMeta").text)
            tile.duration = 0
        }
        // the keys build nothing on a card
        function test_a_card_costs_the_same() {
            edges(3)
            const n = items(tile)
            set("cardGap", 0); set("edgeMerge", true); set("mediaFilter", { layers: [{ source: "grey" }] })
            compare(items(tile), n)
        }
    }
}

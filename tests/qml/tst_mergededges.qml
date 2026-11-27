import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"

// cardGap, edgeMerge, artTone and homeTitle: unset, every grid, strip and picture is as before;
// set, cards and strips overlap by their ::edge width and pictures go through the grey decode.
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
            for (const k of ["cardGap", "edgeMerge", "artTone", "homeTitle", "badgePlace", "chipSeparator", "artDark", "artLight"]) delete Theme.ts[k]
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
            compare(Theme.homeTitle, false)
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
        function test_grey_art_goes_through_the_grey_decode() {
            set("artTone", "grey")
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/grey:http://a/b.jpg")
            compare(GridUi.art("file:///a.jpg"), "image://thumb/grey:file:///a.jpg")
            compare(GridUi.tone("http://a/b.jpg"), "image://thumb/grey:http://a/b.jpg")
            compare(GridUi.art(""), "")
            set("artTone", "colour")
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/http://a/b.jpg")
        }
        // tint: the lightness between two roles, the darker first, both in the url the cache keys on
        function test_tint_art_carries_its_two_colours() {
            set("artTone", "tint")
            const code = Theme.artTintCode
            verify(/^[0-9a-f]{6}-[0-9a-f]{6}$/.test(code), code)
            compare(GridUi.art("http://a/b.jpg"), "image://thumb/tint:" + code + ":http://a/b.jpg")
            compare(GridUi.tone("file:///a.jpg"), "image://thumb/tint:" + code + ":file:///a.jpg")
            const lum = (h) => parseInt(h.slice(0, 2), 16) + parseInt(h.slice(2, 4), 16) + parseInt(h.slice(4, 6), 16)
            verify(lum(code.slice(0, 6)) <= lum(code.slice(7)), "the darker end first: " + code)
            set("artTone", "colour")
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
            set("cardGap", 0); set("edgeMerge", true); set("artTone", "grey")
            compare(items(tile), n)
        }
    }
}

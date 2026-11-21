import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"
import "../../src/qml/components/appearance/placenames.js" as Names

// A tint's Places window: every place the tint colours, by plain name under where
// it shows; a row outlines its items, − hands the place back, and the outlines go
// with the window. The editor's overlay outlines just what the window names.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_selectplaces.qml
Item {
    id: root
    width: 600; height: 400

    // stands in for ThemeBackend: a part is coloured from "<role>[::edge]"
    QtObject {
        id: stub
        property var places: []
        property var released: []
        property int calls: 0
        // a key handed back at a scope: an untinted entry there, which its items now read
        property var scoped: ({})
        function nodeValue(sel, scope, part, chain) {
            calls++
            for (const c of chain || []) if (scoped[sel + "@" + c]) return { from: sel + "@" + c, slots: [] }
            return { from: part.length ? sel + "::" + part : sel, slots: [] }
        }
        function tintPlaces(id) { return id === "t1" ? places : [] }
        function releaseTintPlace(sel, scope, part, tint, chain) {
            released.push([sel, scope, part, tint].join("|"))
            const m = scoped; m[sel + "@" + scope] = true; scoped = m
            ThemeEdit.placesMemo = ({})
        }
        property var assigned: []
        function assignNodeTint(sel, scope, part, tint, slot, chain) { assigned.push([sel, scope, part, tint, slot].join("|")) }
    }

    Item {
        property string themeScope: "library"
        width: 600; height: 400
        Surface { id: card; x: 10; y: 10; width: 200; height: 100; role: "card" }
        Surface { id: dialog; x: 10; y: 120; width: 200; height: 60; role: "dialog"; borderRole: "border"; borderWidth: 2 }
    }
    Item {
        id: playerArea
        property string themeScope: "player"
        width: 600; height: 400
        Surface { id: toast; x: 10; y: 200; width: 200; height: 40; role: "toast" }
    }
    PickHost { id: host }
    Component { id: lateCard; Surface { x: 300; y: 10; width: 100; height: 60; role: "card" } }

    TestCase {
        name: "SelectPlaces"
        when: windowShown
        function cleanup() { ThemeEdit.placesRoles = []; ThemeEdit.outlineRoles = []; ThemeEdit.outlineScope = "" }

        // ---- the overlay ----
        function test_the_overlay_outlines_what_the_window_names() {
            verify(!ThemeEdit.open)
            ThemeEdit.placesOutline = [card]
            verify(host.visible)
            compare(host.reach, [card])
            ThemeEdit.placesOutline = []
            compare(host.reachCount, 0)
            verify(!host.visible)
        }
        function test_a_hovered_editor_row_shows_its_reach_then_the_place_returns() {
            ThemeEdit.placesOutline = [card]
            ThemeEdit.outlineRoles = ["toast"]
            compare(host.reach, [toast])
            ThemeEdit.outlineRoles = []
            compare(host.reach, [card])
        }
        function test_only_the_innermost_item_is_washed() {
            const outer = createTemporaryObject(nested, root), inner = outer.children[outer.children.length - 1]
            ThemeEdit.placesOutline = [outer, inner]
            tryCompare(host, "reachCount", 2)
            verify(host.reach.indexOf(late) >= 0)
        }
        // one reach walk for 2,000 new items: 15 ms; a walk per item takes ~20 s
        function test_a_build_under_a_hovered_row_is_quick() {
            ThemeEdit.outlineRoles = ["card"]
            const t0 = Date.now()
            dots.model = 2000
            stub.calls = 0
            const t0 = Date.now()
            host.refreshReach()
            const dt = Date.now() - t0
            dots.model = 0
            verify(dt < 2000, dt + " ms")
            verify(stub.calls < 50, stub.calls + " lookups")
        }
        function test_cleared_places_outline_nothing() {
            ThemeEdit.placesRoles = ["card"]
            ThemeEdit.placesRoles = []
            compare(host.reachCount, 0)
            verify(!host.visible)
        }

        // ---- the window ----
        function open(places) {
            stub.places = places
            const w = createTemporaryObject(winComp, root)
            w.openFor({ id: "t1", name: "Ink" })
            return w
        }
        function rowsOf(w) { return w.rows.map(r => r.head !== undefined ? "# " + r.head : r.name + (r.dim ? " (dim)" : " " + r.count)) }
        function test_the_window_lists_every_place_under_where_it_shows() {
            const w = open([{ key: "card", node: "card", part: "", scope: "", slot: 0 },
                            { key: "dialog::edge", node: "dialog", part: "edge", scope: "", slot: 0 },
                            { key: "toast", node: "toast", part: "", scope: "", slot: 0 },
                            { key: "menu", node: "menu", part: "", scope: "", slot: 0 }])
            compare(w.heading, "Ink")
            const rows = rowsOf(w)
            const lib = rows.indexOf("# Library"), pl = rows.indexOf("# Player"), off = rows.indexOf("# Not on screen")
            verify(lib >= 0 && pl >= 0 && off > lib && off > pl, JSON.stringify(rows))
            verify(rows.indexOf("Card background 1") > lib, JSON.stringify(rows))
            verify(rows.indexOf("Dialog outline 1") > lib, JSON.stringify(rows))
            verify(rows.indexOf("Toast background 1") > pl, JSON.stringify(rows))
            compare(rows[rows.length - 1], "Menu background · Everywhere (dim)")
            w.visible = false
        }
        function test_a_row_outlines_its_items_and_closing_clears_them() {
            const w = open([{ key: "card", node: "card", part: "", scope: "", slot: 0 },
                            { key: "toast", node: "toast", part: "", scope: "", slot: 0 }])
            const i = w.rows.findIndex(r => r.key === "toast")
            w.hoverIndex = i
            compare(ThemeEdit.placesOutline, [toast])
            compare(host.reach, [toast])
            w.hoverIndex = -1
            compare(ThemeEdit.placesOutline, [])
            // a chosen row stays outlined, and the editor's pick is left alone
            w.choose(w.rows.find(r => r.key === "card"))
            compare(ThemeEdit.placesOutline, [card])
            compare(ThemeEdit.item, null)
            w.visible = false
            compare(ThemeEdit.placesOutline, [])
        }
        function test_remove_hands_the_place_back_where_it_shows() {
            const w = open([{ key: "toast", node: "toast", part: "", scope: "", slot: 0 },
                            { key: "menu", node: "menu", part: "", scope: "", slot: 0 }])
            w.remove(w.rows.find(r => r.key === "toast"))
            compare(stub.released, ["toast|player||t1"])
            // its items read the scoped key now: the row goes, the place is listed as not on screen
            verify(!w.rows.some(r => r.name === "Toast background"), JSON.stringify(rowsOf(w)))
            w.remove(w.rows.find(r => r.key === "menu"))
            compare(stub.released[1], "menu|||t1")
            w.visible = false
        }
        // Pick: the next thing picked takes the tint, and the window lists it
        function test_pick_assigns_the_picked_thing() {
            const w = open([])
            ThemeEdit.placesPick = "t1"
            ThemeEdit.pick(toast, null)
            compare(ThemeEdit.placesPick, "")
            compare(stub.assigned.length, 1)
            verify(stub.assigned[0].indexOf("||t1|-1") > 0, stub.assigned[0])
            w.visible = false
        }
    }
}

import QtQuick
import QtTest
import "../../src/qml/components/appearance/pick.js" as Pick

// The pick under the pointer: the topmost item that names an element wins,
// the window is only the fallback, a Flickable's content is reached when
// its header puts it above the origin, and skipped items are not picked.
Item {
    id: scene
    width: 400; height: 300

    Item {
        id: win
        anchors.fill: parent
        readonly property string themeElement: "window"
        Rectangle {
            id: card
            x: 20; y: 20; width: 100; height: 80
            readonly property string themeElement: "card"
            Text { id: title; x: 4; y: 50; text: "Title" }
        }
        ListView {
            id: list
            x: 200; y: 20; width: 180; height: 200
            model: 5
            header: Item { width: 180; height: 40 }
            delegate: Rectangle {
                readonly property string themeElement: "listRow"
                width: 180; height: 30
            }
        }
        Rectangle {
            id: cover   // a later sibling over part of the card, naming nothing
            x: 90; y: 20; width: 20; height: 20
        }
    }
    Rectangle {
        id: panel   // left out of the pick, as the inspector is
        x: 0; y: 250; width: 400; height: 50
        readonly property string themeElement: "card"
    }

    TestCase {
        name: "Inspector"
        when: windowShown

        function test_a_card_hit_resolves_to_card() {
            const h = Pick.pickAt(scene, 60, 60, [])
            compare(h.id, "card")
            verify(h.item === card)
            // through its title text too
            compare(Pick.pickAt(scene, 30, 75, []).id, "card")
        }
        function test_an_item_naming_nothing_climbs_or_falls_through() {
            // the cover names nothing and climbs to the window, so the card under it wins
            compare(Pick.pickAt(scene, 100, 30, []).id, "card")
            compare(Pick.pickAt(scene, 150, 200, []).id, "window")
        }
        function test_a_list_row_under_a_header() {
            tryVerify(() => list.count === 5)
            const h = Pick.pickAt(scene, 250, 20 + 40 + 45, [])
            compare(h.id, "listRow")
        }
        function test_skipped_items_are_not_picked() {
            compare(Pick.pickAt(scene, 50, 270, []).id, "card")
            compare(Pick.pickAt(scene, 50, 270, [panel]).id, "window")
        }
        function test_type_names() {
            compare(Pick.typeName({ toString: () => "MediaTile_QMLTYPE_42(0x1)" }), "MediaTile")
            compare(Pick.typeName({ toString: () => "Surface_QMLTYPE_20_QML_537(0x1)" }), "Surface")
            compare(Pick.typeName({ toString: () => "QQuickItem(0x1)" }), "QQuickItem")
        }
    }
}

import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"

// One pick: a layout slot maps to the colour item Look edits, and a pick the
// layout makes is not fed back to it.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_pickmodel.qml
Item {
    id: root
    width: 400; height: 200

    component Face: Item {
        property string borderRole: ""
        property real r: 0
        property string role: ""
        property real borderWidth: 0
        property color color: "red"
    }
    component Slot: Item { property bool isBox: false }

    // the bar: its ground fills it
    Item {
        id: bar
        width: 400; height: 100
        Face { id: barGround; anchors.fill: parent; role: "player" }
        Slot { id: keySlot; x: 10; y: 10; width: 40; height: 40
               Face { id: keyFace; anchors.fill: parent; role: "accent" } }
        Slot { id: volSlot; x: 60; y: 10; width: 90; height: 20
               Face { id: volTrack; y: 8; width: 90; height: 4; role: "volumeTrack" } }
        Slot { id: rowSlot; isBox: true; x: 160; y: 10; width: 100; height: 40 }
        Slot { id: lookSlot; isBox: true; x: 270; y: 10; width: 100; height: 40
               Face { id: lookFace; anchors.fill: parent; role: "panel"; visible: false } }
    }

    TestCase {
        name: "PickModel"
        when: windowShown

        function cleanup() { ThemeEdit.clear(); ThemeEdit.layoutPick = "" }

        function test_a_key_picks_its_own_face() { compare(ThemeEdit.layoutTarget(keySlot), keyFace) }
        function test_a_leaf_without_a_ground_picks_its_first_part() { compare(ThemeEdit.layoutTarget(volSlot), volTrack) }
        function test_a_plain_stack_picks_its_containers_colours() { compare(ThemeEdit.layoutTarget(rowSlot), barGround) }
        function test_a_stack_with_a_look_picks_its_look() { compare(ThemeEdit.layoutTarget(lookSlot), lookFace) }
        function test_a_layout_pick_is_not_fed_back() {
            ThemeEdit.pickInLayout("item:[\"play\"]", keyFace, null)
            compare(ThemeEdit.layoutPick, "item:[\"play\"]")
            compare(ThemeEdit.item, keyFace)
            verify(!ThemeEdit.fromLayout)
        }
    }
}

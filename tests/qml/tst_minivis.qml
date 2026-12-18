import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/barstyles"

Item {
    width: 300; height: 60

    QtObject {
        id: stubBar
        property bool visAllowed: true
        property bool visActive: false
        property bool eqActive: false
        property bool customising: false
        signal visToggle()
        signal eqToggle()
        signal queueToggle()
    }
    BarGroup { id: group; bar: stubBar; explicitIds: ["eq", "vis"] }

    TestCase {
        name: "MiniVis"
        when: windowShown

        function cleanup() { stubBar.visAllowed = true }
        function button(id) {
            for (const c of group.children)
                if (c.modelData === id) return c
            return null
        }

        function test_vis_drawn_where_windows_can_be_placed() {
            tryCompare(button("vis"), "width", group.size)
            verify(button("vis").visible)
        }

        function test_vis_gone_without_placement() {
            stubBar.visAllowed = false
            tryCompare(button("vis"), "width", 0)
            verify(!button("vis").visible)
            compare(button("eq").width, group.size)
            tryCompare(group, "implicitWidth", group.size)
        }
    }
}

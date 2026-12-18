import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 300

    QtObject { id: stubState; property real volume: 0.5 }
    QtObject { id: stubPlayer; function setVolume(v) { stubState.volume = v } }
    QtObject { id: stubPresses; signal windowPressed(var window, point at) }
    Rectangle { id: key; x: 40; y: 250; width: 80; height: 20 }

    TestCase {
        name: "VolumeFlyout"
        when: windowShown
        property var fly: null
        function initTestCase() {
            Function("return this")().PlayerState = stubState
            Function("return this")().Player = stubPlayer
            const c = Qt.createComponent("../../src/qml/components/VolumeFlyout.qml")
            verify(c.status === Component.Ready, c.errorString())
            fly = c.createObject(root, { presses: stubPresses })
        }
        function cleanupTestCase() { fly.destroy() }

        function test_only_a_press_on_the_key_swallows_its_click() {
            fly.openFor(key)
            tryCompare(fly, "visible", true)
            stubPresses.windowPressed(root.Window.window, key.mapToGlobal(300, -200))
            tryCompare(fly, "visible", false)
            fly.openFor(key)
            tryCompare(fly, "visible", true)
            stubPresses.windowPressed(root.Window.window, key.mapToGlobal(10, 10))
            tryCompare(fly, "visible", false)
            fly.openFor(key)
            wait(50)
            compare(fly.visible, false)
            fly.close()
        }
    }
}

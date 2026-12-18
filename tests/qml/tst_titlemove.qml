import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 600; height: 80
    MeloWindow { id: win; titled: true; heading: "Queue"; width: 400; height: 300; visible: true }
    SignalSpy { id: spy; target: win; signalName: "titleMoveStarting" }
    TitleBar { id: mainTitle; win: win; width: 600 }
    SignalSpy { id: dragStartSpy; target: mainTitle; signalName: "dragStarted" }
    SignalSpy { id: dragReleaseSpy; target: mainTitle; signalName: "dragReleased" }

    TestCase {
        name: "titlemove"
        when: windowShown

        function init() { spy.clear(); dragStartSpy.clear(); dragReleaseSpy.clear() }

        function press(mods) {
            const t = win.titleBarItem
            verify(t.visible && t.height > 0)
            mousePress(t, t.width * 0.35, t.height / 2, Qt.LeftButton, mods)
            mouseRelease(t, t.width * 0.35, t.height / 2, Qt.LeftButton, mods)
            compare(spy.count, 1)
            return spy.signalArguments[0][0]
        }

        function test_ctrl_press_carries_ctrl() {
            verify((press(Qt.ControlModifier) & Qt.ControlModifier) !== 0)
        }

        function test_plain_press_carries_no_ctrl() {
            verify((press(Qt.NoModifier) & Qt.ControlModifier) === 0)
        }

        function test_title_bar_drag_threshold_and_release() {
            const y = mainTitle.height / 2
            mousePress(mainTitle, 40, y, Qt.LeftButton)
            mouseMove(mainTitle, 42, y)
            compare(dragStartSpy.count, 0)
            mouseRelease(mainTitle, 42, y, Qt.LeftButton)
            compare(dragStartSpy.count, 0)
            compare(dragReleaseSpy.count, 0)

            mousePress(mainTitle, 40, y, Qt.LeftButton)
            mouseMove(mainTitle, 50, y)
            compare(dragStartSpy.count, 1)
            mouseRelease(mainTitle, 50, y, Qt.LeftButton)
            compare(dragReleaseSpy.count, 1)
        }
    }
}

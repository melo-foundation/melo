import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"

// The volume as its word (`"show": "word"`): "vol 72", a drag up or down moves it (across under
// wordDrag "horizontal"), a click
// mutes and gives the level back, the arrow keys step it, and it keeps its width.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_volumeword.qml
Item {
    id: scene
    width: 400; height: 100

    QtObject { id: stubState; property real volume: 0.72 }
    QtObject { id: stubPlayer; function setVolume(v) { stubState.volume = v } }
    Component { id: cellC; VolumeWordCell {} }

    TestCase {
        name: "VolumeWord"
        when: windowShown
        property var cell: null
        function initTestCase() {
            Function("return this")().PlayerState = stubState
            Function("return this")().Player = stubPlayer
        }
        function init() {
            stubState.volume = 0.72
            cell = cellC.createObject(scene, { x: 100, y: 40, host: ({ type: "volume", doc: ({ type: "volume", show: "word", size: 13 }) }) })
            cell.width = cell.implicitWidth; cell.height = cell.implicitHeight
            wait(20)
        }
        function cleanup() { cell.destroy(); wait(10) }
        function word() { return findChild(cell, "volumeWord") }

        function test_it_reads_vol_and_the_level() {
            compare(word().word, "vol 72")
            stubState.volume = 0.05; wait(10)
            compare(word().word, "vol 5")
        }
        function test_it_keeps_its_width() {
            const w = cell.implicitWidth
            stubState.volume = 1; wait(10)
            compare(cell.implicitWidth, w)
            stubState.volume = 0; wait(10)
            compare(cell.implicitWidth, w)
        }
        function test_a_click_mutes_and_gives_it_back() {
            mouseClick(cell, cell.width / 2, cell.height / 2)
            compare(stubState.volume, 0)
            compare(word().word, "vol 0")
            mouseClick(cell, cell.width / 2, cell.height / 2)
            compare(stubState.volume, 0.72)
        }
        function test_a_drag_up_is_louder() {
            const y = cell.height / 2, x = cell.width / 2
            verify(findChild(cell, "volumeWordArea").cursorShape === Qt.SizeVerCursor)
            mousePress(cell, x, y)
            mouseMove(cell, x, y - 10)
            mouseMove(cell, x, y - 20)
            mouseRelease(cell, x, y - 20)
            fuzzyCompare(stubState.volume, 0.72 + 20 / Theme.ctl(200), 0.001)
            mousePress(cell, x, y)
            mouseMove(cell, x + 40, y)
            mouseRelease(cell, x + 40, y)
            fuzzyCompare(stubState.volume, 0.72 + 20 / Theme.ctl(200), 0.001, "across does nothing")
            mousePress(cell, x, y)
            mouseMove(cell, x, y + 400)
            mouseRelease(cell, x, y + 400)
            compare(stubState.volume, 0, "held at 0")
            verify(stubState.volume === 0, "a drag is not a click: no mute toggle")
        }
        function test_horizontal_drags_across() {
            Theme.ts.wordDrag = "horizontal"; Theme.tsChanged(); wait(20)
            const y = cell.height / 2, x = cell.width / 2
            verify(findChild(cell, "volumeWordArea").cursorShape === Qt.SizeHorCursor)
            mousePress(cell, x, y)
            mouseMove(cell, x + 10, y)
            mouseMove(cell, x + 20, y)
            mouseRelease(cell, x + 20, y)
            fuzzyCompare(stubState.volume, 0.72 + 20 / Theme.ctl(200), 0.001)
            delete Theme.ts.wordDrag; Theme.tsChanged(); wait(20)
        }
        function test_the_keys_step_it() {
            cell.forceActiveFocus()
            keyClick(Qt.Key_Right)
            fuzzyCompare(stubState.volume, 0.77, 0.0001)
            keyClick(Qt.Key_Left); keyClick(Qt.Key_Left)
            fuzzyCompare(stubState.volume, 0.67, 0.0001)
        }
    }
}

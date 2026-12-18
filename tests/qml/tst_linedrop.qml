import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 100
    ScrollText { id: label; width: 300; text: "夜に駆ける"; font.family: "Noto Sans"; font.pixelSize: 14 }
    TestCase {
        name: "LineDrop"; when: windowShown
        function test_a_new_face_measures_without_a_loop() {
            failOnWarning(/Binding loop/)
            const was = label.drop
            for (const w of [Font.Bold, Font.Light, Font.Black]) { label.font.weight = w; wait(10) }
            label.font.family = "DejaVu Serif"
            wait(10)
            verify(label.drop >= 0)
            verify(was >= 0)
        }
    }
}

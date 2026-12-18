import QtQuick
import QtTest
import "../../src/qml/components/overlay.js" as Overlay

TestCase {
    name: "OverlayToggle"

    function test_clear() {
        verify(Overlay.clear(true, true, true, false))
        verify(Overlay.clear(true, true, false, true))
        verify(!Overlay.clear(true, true, false, false))
        verify(!Overlay.clear(false, true, true, true))
        verify(!Overlay.clear(true, false, true, true))
    }

    function test_after_click() {
        compare(Overlay.afterClick(true), false)
        compare(Overlay.afterClick(false), true)
    }
}

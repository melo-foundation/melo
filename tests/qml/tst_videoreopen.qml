// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml/components"

// A video window reopened on a warm deck shows its picture at once: the surface
// follows the deck while the window is closed, and the picture fades in over the
// poster only in an open window.
// Run: QT_QPA_PLATFORM=offscreen QML_IMPORT_PATH=tests/qml/stubs qmltestrunner -input tests/qml/tst_videoreopen.qml
Item {
    width: 200; height: 100
    WindowVideo { id: wv; anchors.fill: parent }

    TestCase {
        name: "VideoReopen"
        when: windowShown

        function test_a_closed_window_follows_a_warm_deck() {
            wv.open = false
            wv.warm = true
            compare(wv.surface.running, true)
            wv.warm = false
            compare(wv.surface.running, false)
        }
        function test_a_reopened_window_shows_the_picture_at_once() {
            wv.open = false
            wv.warm = true
            wv.surface.hasFrame = false
            wait(0)
            wv.surface.hasFrame = true     // the deck's picture, while closed
            compare(wv.surface.fade, 1)
            wv.open = true
            compare(wv.surface.fade, 1)    // no poster to fade out
            wv.surface.hasFrame = false    // no picture yet in an open window: it fades in
            tryCompare(wv.surface, "fade", 0)
            wv.surface.hasFrame = true
            verify(wv.surface.fade < 1)
            tryCompare(wv.surface, "fade", 1)
        }
    }
}

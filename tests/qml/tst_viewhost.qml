import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A view the layout shows or hides: kept on Smooth; on Low built when asked for, given
// back 10 s after it was hidden when it can be shown again as it was, and handed what
// it left when it is built again.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_viewhost.qml
Item {
    id: root
    width: 300; height: 200

    Component {
        id: page
        HostedView {
            property int place: 0
            property bool laidOut: false
            function snapshot() { return ({ place: place }) }
            function restore(k) { place = k.place }
            function settle() { return laidOut }
        }
    }
    ViewHost { id: host; anchors.fill: parent; content: page }

    TestCase {
        name: "ViewHost"
        when: windowShown

        function cleanup() { GridUi.memory = "smooth"; host.wanted = false; host.shown = false }

        function test_smooth_builds_ahead_and_keeps() {
            GridUi.memory = "smooth"
            verify(host.item !== null, "built though nothing asked for it")
            host.wanted = true; host.shown = true
            host.wanted = false; host.shown = false
            wait(200)
            verify(host.item !== null, "kept when hidden")
        }

        function test_low_gives_back_and_restores() {
            GridUi.memory = "low"
            host.wanted = true; host.shown = true
            verify(host.item !== null)
            host.item.place = 7
            host.wanted = false; host.shown = false
            wait(3000)
            verify(host.item !== null, "kept through a short absence")
            tryVerify(() => host.item === null, 9000, "given back 10 s after it was hidden")
            host.wanted = true
            verify(host.item !== null, "built again when asked for")
            compare(host.item.place, 7, "handed what it left")
            compare(host.whole(), false, "not whole before it has settled")
            host.item.laidOut = true
            compare(host.whole(), true)
        }

        function test_leaving_low_builds_again() {
            GridUi.memory = "low"
            host.wanted = true; host.shown = true; host.wanted = false; host.shown = false
            tryVerify(() => host.item === null, 11000)
            GridUi.memory = "balanced"
            verify(host.item !== null, "built again, unseen")
        }
    }
}

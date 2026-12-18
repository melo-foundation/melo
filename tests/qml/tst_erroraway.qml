import QtQuick
import QtTest
import "../../src/qml/components"

Item {
    id: root
    width: 520; height: 400

    property int clicks: 0
    property int taps: 0
    MouseArea {
        id: area
        x: 10; y: 10; width: 100; height: 40
        onClicked: root.clicks++
    }
    MouseArea { id: hoverArea; x: 250; y: 10; width: 100; height: 40; hoverEnabled: true }
    Item { id: tapped; x: 130; y: 10; width: 100; height: 40; TapHandler { onTapped: root.taps++ } }
    ErrorBarStack {
        id: stack
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        maxWidth: 480
        notices: [{ key: "error", message: "The download failed.",
                    actions: [{ id: "retry", label: "Try again" }, { id: "report", label: "Report…" }] }]
    }
    PressAway { id: away; keep: (pos) => stack.hit("error", pos) }
    SignalSpy { id: aways; target: away; signalName: "pressedAway" }
    SignalSpy { id: picks; target: stack; signalName: "triggered" }
    SignalSpy { id: gone; target: stack; signalName: "dismissed" }

    TestCase {
        name: "ErrorAway"
        when: windowShown

        function init() { aways.clear(); picks.clear(); gone.clear(); root.clicks = 0; root.taps = 0 }

        function test_a_press_elsewhere_goes_through_and_dismisses() {
            mouseClick(area)
            compare(aways.count, 1)
            compare(root.clicks, 1)
            mouseClick(tapped)
            compare(aways.count, 2)
            compare(root.taps, 1)
            mouseClick(root, 400, 40, Qt.RightButton)
            compare(aways.count, 3)
        }

        function test_hover_still_reaches_what_is_under_it() {
            mouseMove(root, 300, 200)
            tryCompare(hoverArea, "containsMouse", false)
            mouseMove(hoverArea, 20, 20)
            tryCompare(hoverArea, "containsMouse", true)
        }

        function test_its_own_buttons_answer_and_keep_it() {
            mouseClick(findChild(stack, "notice_error_retry"))
            mouseClick(findChild(stack, "notice_error_report"))
            compare(aways.count, 0)
            compare(picks.count, 2)
            compare(picks.signalArguments[0][1], "retry")
            compare(gone.count, 0)
        }

        function test_esc_on_a_focused_button_closes_it() {
            const b = findChild(stack, "notice_error_retry")
            b.forceActiveFocus()
            verify(b.activeFocus)
            keyClick(Qt.Key_Escape)
            compare(gone.count, 1)
            compare(gone.signalArguments[0][0], "error")
        }
    }
}

import QtQuick
import QtTest
import "../../src/qml/components"

// The Subscribe setting's Ask: its two answers, and "Always do this" storing
// the answer as the setting.
Item {
    id: root
    width: 520; height: 420

    QtObject { id: fakeSettings; property string subscribeMode: "ask" }
    SubscribeAsk { id: dlg; settings: fakeSettings }
    SignalSpy { id: chosen; target: dlg; signalName: "chosen" }

    TestCase {
        name: "SubscribeAsk"
        when: windowShown
        function init() { chosen.clear(); fakeSettings.subscribeMode = "ask" }

        function test_title_names_the_channel_and_the_way() {
            dlg.ask({ id: "UCx", name: "Oasis" }, true)
            compare(findChild(dlg, "subscribeAskTitle").text, "Subscribe to Oasis")
            dlg.ask({ id: "UCx", name: "Oasis" }, false)
            compare(findChild(dlg, "subscribeAskTitle").text, "Unsubscribe from Oasis")
            dlg.answer("")
        }

        function test_an_answer_is_reported_and_the_setting_stays() {
            dlg.ask({ id: "UCx", name: "Oasis" }, true)
            mouseClick(findChild(dlg, "subscribeAsk_melo"))
            compare(chosen.count, 1)
            compare(chosen.signalArguments[0][2], "melo")
            compare(chosen.signalArguments[0][1], true)
            compare(fakeSettings.subscribeMode, "ask")
            verify(!dlg.visible)
        }

        function test_always_do_this_sets_the_setting() {
            dlg.ask({ id: "UCx", name: "Oasis" }, true)
            mouseClick(findChild(dlg, "subscribeAsk_always"))
            mouseClick(findChild(dlg, "subscribeAsk_youtube"))
            compare(chosen.signalArguments[0][2], "youtube")
            compare(fakeSettings.subscribeMode, "youtube")
        }

        function test_dismissed_is_no_answer() {
            dlg.ask({ id: "UCx", name: "Oasis" }, true)
            keyClick(Qt.Key_Escape)
            compare(chosen.count, 0)
            verify(!dlg.visible)
        }
    }
}

import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// The dim behind a modal is the scrim role: black at half unless the palette sets it.
Item {
    id: root
    width: 400; height: 300
    PromptDialog { id: prompt }
    SubscribeAsk { id: ask }
    ChoiceDialog { id: choice }

    TestCase {
        name: "Scrim"
        when: windowShown
        property var before: ({})
        function init() { before = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(10)
        }
        function test_every_scrim_draws_the_role() {
            compare(Theme.scrim, Qt.color("#80000000"))
            const scrims = [prompt, ask, choice].map(d => findChild(d, "scrim"))
            for (const s of scrims) {
                verify(s !== null)
                compare(s.color, Theme.scrim)
            }
            Theme.p.scrim = "#40102030"; Theme.pChanged(); wait(10)
            for (const s of scrims) compare(s.color, Qt.color("#40102030"))
        }
    }
}

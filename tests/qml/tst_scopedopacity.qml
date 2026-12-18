import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance/reach.js" as Reach

Item {
    id: root
    width: 400; height: 200

    Item {
        readonly property string themeScope: "home"
        width: 200; height: 100
        Item {
            readonly property string themeScope: "card"
            anchors.fill: parent
            Surface { id: homeCard; anchors.fill: parent; role: "card" }
        }
    }
    Item {
        readonly property string themeScope: "library"
        y: 100; width: 200; height: 100
        Surface { id: libraryCard; anchors.fill: parent; role: "card" }
    }

    TestCase {
        name: "ScopedOpacity"
        when: windowShown

        function test_a_scope_takes_its_own() {
            const om = { "card": 0.9, "card@home": 0.4 }
            compare(Theme.opacityIn(om, "card", homeCard, 0.9), 0.4)
            compare(Theme.opacityIn(om, "card", libraryCard, 0.9), 0.9)
        }
        function test_the_innermost_scope_wins() {
            const om = { "card@home": 0.4, "card@card": 0.2 }
            compare(Theme.opacityIn(om, "card", homeCard, 1), 0.2)
        }
        function test_another_role_is_not_reached() {
            compare(Theme.opacityIn({ "player@home": 0.3 }, "card", homeCard, 1), 1)
        }
        function test_the_key_opacity_writes() {
            compare(Reach.opacityKey("card", "face", { scope: "", everything: false }), "card")
            compare(Reach.opacityKey("card", "face", { scope: "home", everything: false }), "card@home")
            compare(Reach.opacityKey("card", "edge", { scope: "home", everything: false }), "card@home")
            compare(Reach.opacityKey("player", "ink", { scope: "bar.title", everything: false }), "")
            compare(Reach.opacityKey("card", "face", { scope: "home", everything: true }), "")
        }
        function test_no_scoped_key_is_the_role() {
            verify(!Theme.opacityScoped)
            compare(homeCard.fillOpacity, homeCard.r ? homeCard.r.opacity : 1)
        }
    }
}

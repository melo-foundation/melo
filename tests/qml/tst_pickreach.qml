import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance/reach.js" as Reach

// A pick reaches the picked thing's own container first: the bar's title
// alone, a card's titles in Cards. Everywhere is a wider reach the user chooses.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_pickreach.qml
Item {
    id: root
    width: 600; height: 200

    // the player bar's title as BarLayout nests it: its cell inside panels inside panels
    Item {
        readonly property string themeScope: "player"
        width: 600; height: 80
        Surface { id: playerGround; anchors.fill: parent; role: "player" }
        Item {
            readonly property string themeScope: "bar.panel"
            anchors.fill: parent
            Surface { id: outerPanel; anchors.fill: parent; role: "card" }
            Item {
                readonly property string themeScope: "bar.panel"
                x: 4; y: 4; width: 560; height: 60
                Surface { id: innerPanel; anchors.fill: parent; role: "card" }
                Item {
                    readonly property string themeScope: "bar.title"
                    readonly property string themeLabel: "Title"
                    width: 200; height: 30
                    InkText { id: barTitle; text: "Song"; ink: "text" }
                }
            }
        }
    }
    Item {
        readonly property string themeScope: "card"
        y: 100; width: 200; height: 60
        InkText { id: cardTitle; text: "Card"; ink: "text" }
    }
    InkText { id: bare; y: 170; text: "Bare"; ink: "text" }

    TestCase {
        name: "PickReach"
        when: windowShown
        function cleanup() { ThemeEdit.clear() }

        function reachOf(it) {
            ThemeEdit.pick(it, null)
            const opts = Reach.options(Reach.baseNode(ThemeEdit.nodeOf(ThemeEdit.role)), ThemeEdit.scopes, ThemeEdit.scopeLabels)
            return opts[ThemeEdit.reachIndex]
        }
        // the bar title's edits go to text@bar.title, never the unscoped text
        function test_the_bar_title_alone() {
            const r = reachOf(barTitle)
            compare(r.scope, "bar.title")
            compare(r.everything, false)
            compare(r.label, "Title only")
        }
        function test_a_card_title_in_cards() {
            const r = reachOf(cardTitle)
            compare(r.scope, "card")
            compare(r.everything, false)
        }
        function test_nothing_around_it_is_everywhere() {
            compare(reachOf(bare).scope, "")
        }
        // the trail shows a scope nested in itself once; its crumb picks the innermost by identity
        function test_nested_panels_are_one_crumb() {
            ThemeEdit.pick(barTitle, null)
            const sc = ThemeEdit.scopes, shown = Reach.crumbs("Ink.Text", sc, ThemeEdit.scopeLabels).reverse()
            compare(shown, ["Title", "Title", "Panel", "Player"])
            ThemeEdit.pickContainerAt(Reach.crumbDepth(2, sc))
            verify(ThemeEdit.item === innerPanel, "Panel picked " + ThemeEdit.item)
            ThemeEdit.pick(barTitle, null)
            ThemeEdit.pickContainerAt(Reach.crumbDepth(3, ThemeEdit.scopes))
            verify(ThemeEdit.item === playerGround, "Player picked " + ThemeEdit.item)
        }
        // words show their own rows; the surface behind them is picked from the trail
        function test_words_show_their_ink_alone() {
            ThemeEdit.pick(barTitle, null)
            compare(ThemeEdit.part, "ink")
            compare(Reach.partRows(ThemeEdit.part, true, "Ink.Text").map(r => r.l), ["Text"])
            compare(Reach.opacityKey(ThemeEdit.surfaceRole, ThemeEdit.part, { scope: "bar.title", everything: false }), "")
            ThemeEdit.pickContainerAt(Reach.crumbDepth(2, ThemeEdit.scopes))
            compare(ThemeEdit.part, "face")
            compare(Reach.partRows(ThemeEdit.part, true, "Surface.Card").map(r => r.l), ["Face", "Edge"])
            compare(Reach.opacityKey(ThemeEdit.role, ThemeEdit.part, { scope: "bar.panel", everything: false }), "card@bar.panel")
        }
        // a scope nested in itself is one reach: the same write
        function test_nested_panels_are_one_reach() {
            const scopes = ["bar.title", "bar.panel", "bar.panel", "bar.panel", "player", "window"]
            const labels = Reach.options("Ink.Text", scopes, { "bar.title": "Title" }).map(r => r.label)
            compare(labels, ["Titles everywhere", "Title only", "Panel only", "Titles in Player",
                             "Everything in Title", "Everything in Panel", "Everything in Player"])
            compare(Reach.nextOut({ scope: "bar.panel", everything: false }, scopes), "player")
        }
    }
}

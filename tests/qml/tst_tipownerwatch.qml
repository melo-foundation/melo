import QtQuick
import QtTest
import "../../src/qml/components"

// The tooltip goes with its item, including when the item's own handler let it go first.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_tipownerwatch.qml
Item {
    id: rootItem
    width: 200; height: 200

    QtObject {
        id: popup
        property bool visible: false
        property var owner: null
        property int drops: 0
        function showFor(item) { owner = item; visible = true }
        function hideFor(item) { if (owner === item) { visible = false; owner = null } }
        function drop() { drops++; if (visible || owner) { visible = false; owner = null } }
    }
    TipOwnerWatch { popup: popup }

    // a label that hides its own tip first, as Tip.hide(item) does
    Component { id: selfHiding; Item { width: 10; height: 10; onVisibleChanged: if (!visible) popup.hideFor(this) } }
    Component { id: plain; Item { width: 10; height: 10 } }

    TestCase {
        name: "TipOwnerWatch"
        function init() { popup.visible = false; popup.owner = null; popup.drops = 0 }

        function test_hidden_owner_drops_the_tip() {
            const it = createTemporaryObject(plain, rootItem)
            popup.showFor(it)
            it.visible = false
            compare(popup.drops, 1)
            verify(!popup.visible)
        }

        function test_owner_that_let_go_first() {
            const it = createTemporaryObject(selfHiding, rootItem)
            popup.showFor(it)
            failOnWarning(/TypeError/)
            it.visible = false
            verify(!popup.visible)
            compare(popup.owner, null)
        }

        function test_destroyed_owner_drops_the_tip() {
            const it = plain.createObject(rootItem)
            popup.showFor(it)
            it.destroy()
            wait(0)
            verify(!popup.visible)
            compare(popup.drops, 1)
        }

        // a tip moved to another label, then the first label destroyed: the tip stays
        function test_destroyed_former_owner_keeps_the_tip() {
            const a = plain.createObject(rootItem), b = createTemporaryObject(plain, rootItem)
            popup.showFor(a)
            popup.showFor(b)
            a.destroy()
            wait(0)
            verify(popup.visible)
            compare(popup.owner, b)
        }
    }
}

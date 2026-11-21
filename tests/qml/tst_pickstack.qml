import QtQuick
import QtTest
import "../../src/qml/components/appearance/pick.js" as PickJs

// The picker's stack under the pointer: paint order (z, then tree order,
// children over their parent), what is skipped, and Tab's stepping.
Item {
    id: scene
    width: 200; height: 200

    Rectangle { id: bar; objectName: "bar"; x: 0; y: 100; width: 200; height: 100; color: "#202020"
        Rectangle { id: seek; objectName: "seek"; x: 10; y: 40; width: 180; height: 20; color: "#404040"
            Rectangle { id: pill; objectName: "pill"; x: 50; y: 0; width: 20; height: 20; color: "#ffffff" } }
        // later in the tree, but under: z
        Rectangle { id: under; objectName: "under"; x: 0; y: 0; width: 200; height: 100; z: -1; color: "#101010" }
        Rectangle { id: hidden; objectName: "hidden"; x: 0; y: 0; width: 200; height: 100; visible: false }
        Rectangle { id: faded; objectName: "faded"; x: 0; y: 0; width: 200; height: 100; opacity: 0 }
    }
    Rectangle { id: clear; objectName: "clear"; x: 0; y: 0; width: 100; height: 100; color: "transparent"
                property string borderRole: "border"; property real borderWidth: 0 }
    Rectangle { id: clearTap; objectName: "clearTap"; x: 100; y: 0; width: 100; height: 100; color: "transparent"
                property string borderRole: "border"; property real borderWidth: 0
                MouseArea { anchors.fill: parent } }

    // a player bar (PlayerBar's layout and settleLayout) drawing the mini slot
    Item { id: miniBar; property string layout: "barMini:rows"; property string settleLayout: ""
        Item { id: miniPlay } }
    Item { id: npBar; property string layout: "barNp:centre"; property string settleLayout: "" }

    // a button: what takes its presses holds a face and a glyph; another draws its glyph on the bar alone
    Item { id: btn; MouseArea { anchors.fill: parent }
        Rectangle { id: btnFace }
        Item { id: btnGlyph } }
    Item { id: bareBtn; MouseArea { anchors.fill: parent }
        Item { id: bareGlyph } }

    TestCase {
        name: "PickStack"
        when: windowShown

        function names(list) { return list.map(i => i.objectName).filter(n => n.length > 0) }

        // a glyph goes under the face it sits on: one click the button, two its glyph
        function test_glyphs_go_under_their_face() {
            const glyph = { n: "glyph" }, face = { n: "face" }, bar = { n: "bar" }, other = { n: "other" }
            const isG = it => it === glyph, faceOf = it => it === glyph ? face : null
            compare(PickJs.glyphsUnder([glyph, face, bar], isG, faceOf).map(x => x.n), ["face", "glyph", "bar"])
            compare(PickJs.glyphsUnder([glyph, other, face], isG, faceOf).map(x => x.n), ["other", "face", "glyph"])
            compare(PickJs.glyphsUnder([glyph, bar], isG, faceOf).map(x => x.n), ["glyph", "bar"], "no face under it")
            compare(PickJs.glyphsUnder([face, glyph], isG, faceOf).map(x => x.n), ["face", "glyph"])
        }
        function test_a_glyph_face_is_inside_its_button() {
            compare(PickJs.faceOf(btnGlyph, g => btnFace), btnFace)
            compare(PickJs.faceOf(bareGlyph, g => bar), null, "the bar is not its face")
            compare(PickJs.faceOf(bareGlyph, g => null), null)
        }
        function test_paintOrder() {
            // over the pill: pill, seek bar, player bar, then the one z put under
            compare(names(PickJs.itemsAt(scene, 65, 150, [])), ["pill", "seek", "bar", "under"])
            compare(names(PickJs.itemsAt(scene, 150, 150, [])), ["seek", "bar", "under"])
            compare(names(PickJs.itemsAt(scene, 5, 105, [])), ["bar", "under"])
            // a skipped subtree is left out
            compare(names(PickJs.itemsAt(scene, 65, 150, [seek])), ["bar", "under"])
        }

        function test_slotOfPick() {
            compare(PickJs.slotOf(miniPlay), "barMini")
            compare(PickJs.slotOf(miniBar), "barMini")
            compare(PickJs.slotOf(npBar), "barNp")
            compare(PickJs.slotOf(pill), "")
            compare(PickJs.slotOf(null), "")
        }

        function test_skipsWhatIsNotThere() {
            verify(!PickJs.pickable(hidden))
            verify(!PickJs.pickable(faded))
            verify(PickJs.pickable(pill))
            // an empty face is skipped unless something on it takes input
            verify(!PickJs.pickable(clear))
            verify(PickJs.pickable(clearTap))
        }

        function test_tabSteps() {
            compare(PickJs.stepIndex(4, 0, 1), 1)
            compare(PickJs.stepIndex(4, 3, 1), 0)
            compare(PickJs.stepIndex(4, 0, -1), 3)
            compare(PickJs.stepIndex(0, 0, 1), -1)
            const a = [pill, seek, bar], b = [pill, seek, bar, under]
            // the same topmost keeps what Tab reached
            compare(PickJs.keptIndex(a, b, 2), 2)
            compare(PickJs.keptIndex(a, a, 1), 1)
            // another topmost starts over at the top
            compare(PickJs.keptIndex(a, [seek, bar], 2), 0)
            compare(PickJs.keptIndex([], a, -1), 0)
            compare(PickJs.keptIndex(a, [], 1), -1)
        }
    }
}

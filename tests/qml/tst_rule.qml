import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A menu rule or divider: its colour while its role is a colour, its role's stack (a
// tint's layers) drawn in it while the role is one, and no fill built otherwise.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_rule.qml
Item {
    id: root
    width: 200; height: 40
    Rule { id: rule; role: "divider"; width: 200; height: 2 }
    TestCase {
        name: "Rule"; when: windowShown
        function fill() { for (const c of rule.children) if (c.objectName === "ruleFill") return c; return null }
        function test_fill_only_with_layers() {
            const keep = Theme.p.divider
            Theme.p.divider = "#ff0000"; Theme.pChanged(); wait(20)
            compare(fill(), null)
            verify(Qt.colorEqual(rule.color, "#ff0000"))
            Theme.p.divider = { layers: [{ colour: "#ff0000", source: "gradient", params: { colours: ["#ff0000", "#0000ff"], speed: 0 } }] }
            Theme.pChanged(); wait(20)
            verify(rule.filled)
            verify(fill() !== null, "the stack is drawn in the rule")
            compare(rule.color.a, 0)
            Theme.p.divider = "#00ff00"; Theme.pChanged(); wait(50)
            compare(fill(), null)
            verify(Qt.colorEqual(rule.color, "#00ff00"))
            if (keep === undefined) delete Theme.p.divider; else Theme.p.divider = keep
            Theme.pChanged()
        }
    }
}

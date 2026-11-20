import QtQuick
import QtTest
import "../../src/qml/components/appearance/stylepick.js" as StylePick

// A preset exports under the name it is shown by; a failed write leaves a notice.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_presetexport.qml
TestCase {
    name: "PresetExport"
    QtObject {
        id: tb
        property bool writes: true
        property string lastError: ""
        property var calls: []
        function presets(kind) { return [{ id: "compact", name: "Compact" }, { id: "mine-1", name: "My controls" }] }
        function exportCurrent(kind, name, path) { calls.push([kind, name, path]); return writes }
    }
    function init() { tb.writes = true; tb.lastError = ""; tb.calls = [] }

    function test_nameIsThePresetsTitle() {
        compare(StylePick.exportName(tb, "controls", "mine-1", "Controls"), "My controls")
        compare(StylePick.exportName(tb, "controls", "compact", "Controls"), "Compact")
        compare(StylePick.exportName(tb, "controls", "Custom", "Controls"), "Controls")
        compare(StylePick.exportName(tb, "controls", "Theme", "Controls"), "Controls")
    }
    function test_exportPassesTheName() {
        const r = StylePick.exportTo(tb, "controls", "My controls", "/x/My controls.json")
        compare(tb.calls[0][1], "My controls")
        verify(!r.bad)
        compare(r.notice, "Exported My controls")
    }
    function test_failedWriteReports() {
        tb.writes = false
        let r = StylePick.exportTo(tb, "controls", "Compact", "/ro/Compact.json")
        verify(r.bad)
        compare(r.notice, "Could not write /ro/Compact.json. Pick another folder.")
        tb.lastError = "Could not write /ro/Compact.json. Pick another folder."
        r = StylePick.exportTo(tb, "controls", "Compact", "/ro/Compact.json")
        compare(r.notice, tb.lastError)
    }
}

// ctest: file reads
import QtQuick
import QtTest

TestCase {
    name: "IconChars"

    readonly property var files: [
        "components/SettingsWindow.qml", "components/plugingrants.js", "components/RefreshKey.qml",
        "components/VideoDelayRow.qml", "components/OnboardingWindow.qml",
        "components/appearance/AdvancedEntries.qml", "components/appearance/PlacesWindow.qml",
        "components/appearance/MediaFilterRows.qml", "components/appearance/LookPanel.qml",
        "components/appearance/ThemeEditorWindow.qml", "components/ImageFillSettings.qml",
        "views/SearchView.qml", "views/ChannelView.qml", "views/HistoryView.qml", "views/PlaylistView.qml"
    ]
    readonly property var icon: /[⚠◀▶▸▾›‹←→↑↓↖↗↘↙•↻⟳✓✕✗×−★♥⋯⚙]|\\u(26a0|25c0|25b6|25b8|25be|203a|2039|2190|2192|2191|2193|2196|2197|2198|2199|2022|21bb|27f3|2713|2715|2717|00d7|2212|2605|2665|22ef|2699)/i

    readonly property var allowed: ['label: "− " + adv.pointerLabel(k)', '"×" + scaleS.live']

    function read(path) {
        const r = new XMLHttpRequest()
        r.open("GET", Qt.resolvedUrl("../../src/qml/" + path), false)
        r.send()
        verify(r.responseText.length > 0, path + " unread: the runner needs QML_XHR_ALLOW_FILE_READ=1")
        return r.responseText
    }
    function code(line) {
        let q = ""
        for (let i = 0; i < line.length; ++i) {
            const c = line[i]
            if (q) { if (c === "\\") ++i; else if (c === q) q = ""; continue }
            if (c === "\"" || c === "'" || c === "`") q = c
            else if (c === "/" && line[i + 1] === "/") return line.slice(0, i)
        }
        return line
    }

    function test_no_typed_icons() {
        const hits = []
        for (const f of files) {
            const lines = read(f).split("\n")
            for (let i = 0; i < lines.length; ++i) {
                const c = allowed.reduce((t, a) => t.replace(a, ""), code(lines[i]))
                if (icon.test(c)) hits.push(f + ":" + (i + 1) + ": " + lines[i].trim())
            }
        }
        compare(hits.join("\n"), "")
    }
}

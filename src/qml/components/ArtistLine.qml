import QtQuick
import ".."

Item {
    id: line
    property var names: []
    property var ids: []
    property string fallback: ""
    property string prefix: ""
    property string suffix: ""
    property string ink: "textDim"
    property font font
    property string step: ""
    property bool active: false
    property int hot: -1
    property bool plainShown: true
    readonly property bool showing: !!pieces.item
    readonly property bool linked: names.length > 0 && ids.length === names.length && ids.some((i) => !!i)
    readonly property string plain: prefix + (names.length ? names.join(", ") : fallback) + suffix

    implicitHeight: label.implicitHeight
    height: implicitHeight
    readonly property real base: label.baselineOffset - Theme.lineDrop(label)
    baselineOffset: base

    InkText {
        id: label
        width: parent.width
        visible: line.plainShown && !pieces.item
        elide: Text.ElideRight
        text: line.plain
        ink: line.ink
        font: line.font
        step: line.step
        transform: Translate { y: line.base - label.baselineOffset }
    }
    Loader {
        id: pieces
        active: line.active && line.linked
        sourceComponent: Row {
            width: line.width
            clip: true
            InkText { id: pre; text: line.prefix; ink: line.ink; font: line.font; step: line.step; visible: text.length > 0
                      transform: Translate { y: line.base - pre.baselineOffset } }
            Repeater {
                model: line.names
                InkText {
                    id: piece
                    required property int index
                    required property var modelData
                    readonly property bool isName: true
                    text: modelData + (index < line.names.length - 1 ? ", " : "")
                    ink: line.hot === index ? "text" : line.ink
                    font.family: line.font.family
                    font.pixelSize: line.font.pixelSize
                    font.underline: line.hot === index
                    font.capitalization: line.font.capitalization
                    step: line.step
                    transform: Translate { y: line.base - piece.baselineOffset }
                }
            }
            InkText {
                id: tail
                width: Math.max(0, line.width - x)
                elide: Text.ElideRight
                text: line.suffix; ink: line.ink; font: line.font; step: line.step
                transform: Translate { y: line.base - tail.baselineOffset }
            }
        }
    }

    function indexAt(from, x, y) {
        if (!pieces.item) return -1
        const row = pieces.item as Item
        const kids = row.children
        for (let i = 0; i < kids.length; i++) {
            const k = kids[i]
            if (!k.isName || !line.ids[k.index]) continue
            const p = k.mapFromItem(from, x, y)
            if (p.x >= 0 && p.y >= -2 && p.x < k.implicitWidth - (k.index < line.names.length - 1 ? 8 : 0) && p.y < k.height + 2) return k.index
        }
        return -1
    }
    function track(from, x, y) { line.hot = line.indexAt(from, x, y) }
    function pick(from, x, y) {
        const i = line.indexAt(from, x, y)
        if (i < 0) return null
        const id = String(line.ids[i])
        return id.startsWith("artist:") ? { artist: true, id: "", owner: id, name: line.names[i] } : { id: id, name: line.names[i] }
    }
    onActiveChanged: if (!active) hot = -1
}

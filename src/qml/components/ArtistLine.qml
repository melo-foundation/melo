import QtQuick
import ".."

// A row's second line, "artists · album", whose artist names open their
// channels. Plain text until the row is hovered; then each linked name is its
// own piece, so the row's MouseArea can ask which name is under the pointer
// (pick) and underline it (track). The owner keeps every click.
Item {
    id: line
    property var names: []          // artist names
    property var ids: []            // a UC… per name, same order; none, no links
    property string fallback: ""    // the line's names when there are no artists
    property string prefix: ""
    property string suffix: ""      // " · album"
    property string ink: "textDim"
    property font font
    property string step: ""        // the plain line's type step: its tracking and line height
    property bool active: false     // the row is hovered
    property int hot: -1            // the name under the pointer
    property bool plainShown: true  // false: the owner draws the plain line, this only the pieces
    readonly property bool showing: !!pieces.item
    readonly property bool linked: names.length > 0 && ids.length === names.length && ids.some((i) => !!i)
    readonly property string plain: prefix + (names.length ? names.join(", ") : fallback) + suffix

    implicitHeight: label.implicitHeight
    height: implicitHeight
    // the plain line's baseline, lifted by its fallback drop as ScrollText lifts it: every piece
    // sits on it, so a CJK album does not drop 3.5 px below a Latin name when the row is hovered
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

    // the name under (x, y) in `from`'s coordinates: its index, or -1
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
    // the channel under (x, y), or null
    function pick(from, x, y) {
        const i = line.indexAt(from, x, y)
        return i >= 0 ? { id: line.ids[i], name: line.names[i] } : null
    }
    onActiveChanged: if (!active) hot = -1
}

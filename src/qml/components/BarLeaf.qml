import QtQuick
import "barcells"
import ".."
import "barkeys.js" as Keys

// A leaf of a stacked bar: the element the document names, loaded by type.
// Its slot lays it out; this says how big it wants to be. What barcells/
// read as `host`.
Item {
    id: leaf
    // the StackSlot it sits in
    required property var host
    // a slot torn down before its leaf reads no document
    readonly property var doc: host.doc || ({})
    readonly property var bar: host.surface ? host.surface.bar : null
    readonly property var layout: host.surface ? host.surface.layout : null
    // the ink the enclosing box asks its words to take, if it asks for one
    readonly property string ink: host.ink || ""
    // bar.<id>, else bar.<type>: one leaf can differ from the next
    readonly property string themeScope: (host.surface && host.surface.scope ? host.surface.scope : "bar") + "." + (doc.id || type)
    readonly property string themeLabel: Keys.cellLabel(doc, typeof BarButtons !== "undefined" ? BarButtons : null)
    readonly property string type: doc.type || "spacer"
    // a key or melo's own button can show its word (`show: word`); a plugin's keeps its icon
    function wordy() {
        return type === "prev" || type === "play" || type === "playdisc" || type === "next"
            || (type === "button" && !String(doc.id || "").startsWith("plugin:"))
    }
    // a document length in px, at the bar's scale
    function scaled(px) { return host && typeof host.scaled === "function" ? host.scaled(px) : Theme.bar(px) }
    // its own width and height, as the surface scales a box of its type
    function boxScaled(px) {
        if (host && typeof host.boxScaled === "function") return host.boxScaled(px)
        const ctl = type === "prev" || type === "play" || type === "playdisc" || type === "next" || type === "button" || type === "volume"
        return type === "thumb" ? Theme.art(px) : ctl ? Theme.ctl(px) : Theme.bar(px)
    }
    function inkOr(def) { return ink.length > 0 && !Theme.scopeHas(def, themeScope) ? ink : def }
    function fmt(v) {
        if (!isFinite(v) || v <= 0) return "0:00"
        const m = Math.floor(v / 60), sec = Math.floor(v % 60)
        return m + ":" + (sec < 10 ? "0" : "") + sec
    }
    // as a bar cell answers the queries that walk the bar
    readonly property bool shown: host.shown === true
    readonly property var body: content.item
    readonly property bool ready: content.status === Loader.Ready
    // a button without an id is nothing
    // a px width or height is the leaf's box; else the element's own size
    // `edge: n`: the n-th of the theme's edge columns from the right (Theme.edgeColumns), its pitch
    // less the rule before it, so the cell's rule falls on the column's line
    // `edgeUnder: px`: under that bar width, its own width again, so a narrow bar keeps its room
    readonly property real edgeW: typeof doc.edge !== "number" ? 0
        : typeof doc.edgeUnder === "number" && (host.surface ? host.surface.width : 0) < doc.edgeUnder ? 0
        : Theme.edgeColumn(doc.edge)
    implicitWidth: type === "button" && !doc.id ? 0 : edgeW > 0 ? edgeW - Theme.gridRule : typeof doc.width === "number" ? boxScaled(doc.width)
                   : content.item ? content.item.implicitWidth : 0
    implicitHeight: typeof doc.height === "number" ? boxScaled(doc.height) : content.item ? content.item.implicitHeight : 0
    // built now; a Row content sizes itself at the next polish, forceLayout sizes it now
    function finish() {
        content.asynchronous = false
        const row = content.item as Row
        if (row) row.forceLayout()
    }
    Component.onCompleted: Theme.cellBuilds++
    Loader {
        id: content
        anchors.fill: parent
        asynchronous: true
        sourceComponent: leaf.doc.show === "word" && leaf.wordy() ? wordC
                       : leaf.doc.show === "word" && leaf.type === "volume" ? volumeWordC
                       : leaf.type === "thumb" ? thumbC : leaf.type === "title" ? titleC : leaf.type === "artist" ? artistC
                       : leaf.type === "prev" || leaf.type === "play" || leaf.type === "playdisc" || leaf.type === "next" ? transportC
                       : leaf.type === "scrub" ? scrubC
                       : leaf.type === "elapsed" || leaf.type === "total" || leaf.type === "countdown" || leaf.type === "time" ? timesC
                       : leaf.type === "button" ? buttonC : leaf.type === "volume" ? volumeC
                       : spacerC
    }

    Component { id: thumbC;     ThumbCell     { host: leaf } }
    Component { id: titleC;     TitleCell     { host: leaf } }
    Component { id: artistC;    ArtistCell    { host: leaf } }
    Component { id: transportC; TransportCell { host: leaf } }
    Component { id: scrubC;     ScrubCell     { host: leaf } }
    Component { id: timesC;     TimesCell     { host: leaf } }
    Component { id: buttonC;    ButtonCell    { host: leaf } }
    Component { id: volumeC;    VolumeCell    { host: leaf } }
    Component { id: spacerC;    SpacerCell    { host: leaf } }
    Component { id: wordC;      WordCell      { host: leaf } }
    Component { id: volumeWordC; VolumeWordCell { host: leaf } }
}

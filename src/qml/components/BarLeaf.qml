import QtQuick
import "barcells"
import ".."
import "barkeys.js" as Keys

Item {
    id: leaf
    required property var host
    readonly property var doc: host.doc || ({})
    readonly property var bar: host.surface ? host.surface.bar : null
    readonly property var layout: host.surface ? host.surface.layout : null
    readonly property string ink: host.ink || ""
    readonly property string themeScope: (host.surface && host.surface.scope ? host.surface.scope : "bar") + "." + (doc.id || type)
    readonly property string themeLabel: Keys.cellLabel(doc, typeof BarButtons !== "undefined" ? BarButtons : null)
    readonly property string type: doc.type || "spacer"
    function wordy() {
        return type === "prev" || type === "play" || type === "playdisc" || type === "next"
            || (type === "button" && !String(doc.id || "").startsWith("plugin:"))
    }
    function scaled(px) { return host && typeof host.scaled === "function" ? host.scaled(px) : Theme.bar(px) }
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
    readonly property bool shown: host.shown === true
    readonly property var body: content.item
    readonly property bool ready: content.status === Loader.Ready
    readonly property real edgeW: typeof doc.edge !== "number" ? 0
        : typeof doc.edgeUnder === "number" && (host.surface ? host.surface.width : 0) < doc.edgeUnder ? 0
        : Theme.edgeColumn(doc.edge)
    implicitWidth: type === "button" && !doc.id ? 0 : edgeW > 0 ? edgeW - Theme.gridRule : typeof doc.width === "number" ? boxScaled(doc.width)
                   : content.item ? content.item.implicitWidth : 0
    implicitHeight: typeof doc.height === "number" ? boxScaled(doc.height) : content.item ? content.item.implicitHeight : 0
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
                       : leaf.type === "source" ? sourceC
                       : leaf.type === "button" ? buttonC : leaf.type === "volume" ? volumeC
                       : spacerC
    }

    Component { id: thumbC;     ThumbCell     { host: leaf } }
    Component { id: titleC;     TitleCell     { host: leaf } }
    Component { id: artistC;    ArtistCell    { host: leaf } }
    Component { id: transportC; TransportCell { host: leaf } }
    Component { id: scrubC;     ScrubCell     { host: leaf } }
    Component { id: timesC;     TimesCell     { host: leaf } }
    Component { id: sourceC;    SourceCell    { host: leaf } }
    Component { id: buttonC;    ButtonCell    { host: leaf } }
    Component { id: volumeC;    VolumeCell    { host: leaf } }
    Component { id: spacerC;    SpacerCell    { host: leaf } }
    Component { id: wordC;      WordCell      { host: leaf } }
    Component { id: volumeWordC; VolumeWordCell { host: leaf } }
}

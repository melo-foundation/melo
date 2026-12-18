import QtQuick
import ".."
import "../.."
import "../barkeys.js" as Keys
import "../creatormenu.js" as CreatorMenu
import "../sourcemenu.js" as SourceMenu

Row {
    id: root
    property var bar
    property string layout: "rows"
    property string side: "right"
    property int size: Theme.ctl(22)
    property real stroke: 2
    spacing: Theme.gap(6)
    property var explicitIds: null
    readonly property var ids: explicitIds !== null ? explicitIds : []
    function hides(id) {
        return id === "vis" && !editing && !!bar && bar.visAllowed === false
    }
    readonly property bool customising: bar ? bar.customising === true : false
    readonly property bool editing: customising || Theme.arranging
    function rectOf(id, target) {
        for (let i = 0; i < rep.count; ++i) {
            const it = rep.itemAt(i)
            if (it && it.modelData === id) return it.mapToItem(target, 0, 0, it.width, it.height)
        }
        return null
    }

    property bool inLibrary: false
    property bool downloaded: false
    function refresh() {
        const t = PlayerState.currentTrack
        inLibrary = !!(t && t.id) && Library.isInLibrary(t.id)
        downloaded = inLibrary && Library.isDownloaded(t.id)
    }
    Connections { target: Library; function onCountsChanged() { root.refresh() } }
    Connections { target: PlayerState; function onTrackChanged() { root.refresh(); root.refreshCreator() } }
    Component.onCompleted: { refresh(); refreshCreator() }

    property var subs: typeof Subscriptions !== "undefined" ? Subscriptions : null
    property var creator: null
    property bool subscribed: false
    function refreshCreator() {
        creator = PlayerState.hasTrack ? CreatorMenu.firstCreator(PlayerState.currentTrack) : null
    }
    function refreshSubscribed() { subscribed = CreatorMenu.isSubscribed(subs, creator) }
    onCreatorChanged: refreshSubscribed()
    onSubsChanged: refreshSubscribed()
    Connections { target: root.subs; function onListChanged() { root.refreshSubscribed() } }

    readonly property bool localTrack: !!PlayerState.currentTrack
                                       && String(PlayerState.currentTrack.id || "").startsWith("local-")
    function pluginOf(id) {
        if (!id.startsWith("plugin:") || typeof BarButtons === "undefined" || !BarButtons) return null
        const dep = BarButtons.generation
        const key = id.slice(7)
        for (const b of BarButtons.all()) if (b.pluginId + "." + b.id === key) return b
        return null
    }
    function glyphOf(id) {
        return id === "library" ? (inLibrary ? "check" : "plus")
             : id === "volume" ? (PlayerState.volume > 0 ? "volume" : "volumeMute")
             : id === "repeat" ? (PlayerState.repeat === 1 ? "repeatOne" : "repeat") : id
    }
    function activeOf(id) {
        switch (id) {
        case "library": return inLibrary
        case "radio": return PlayerState.radioActive
        case "eq":    return bar ? bar.eqActive === true : false
        case "queue": return PlayerState.showPanel && PlayerState.hasTrack
                             && !(bar && bar.miniActive === true && bar.visAllowed === false)
        case "vis":   return bar ? bar.visActive === true : false
        case "lyrics": return bar ? bar.lyricsActive === true : false
        case "mini":  return false
        case "repeat": return PlayerState.repeat !== 0
        case "like":  return Likes.playingLiked
        case "dislike": return Likes.playingDisliked
        case "subscribe": return subscribed
        case "download": return PlayerState.hasTrack && Downloads.mark(PlayerState.currentTrack.id) === "active"
        }
        return false
    }
    function enabledOf(id) {
        if (id.startsWith("plugin:")) return true
        if (id === "eq" || id === "mini" || id === "repeat" || id === "volume") return true
        if (id === "radio") {
            if (!PlayerState.hasTrack) return false
            const c = SourceMenu.caps(PlayerState.currentTrack, bar && bar.pluginSources ? bar.pluginSources : [],
                                      bar ? bar.stationList : undefined, typeof Settings !== "undefined" ? Settings.stationsMode : "")
            return c.radio || c.station
        }
        if (id === "link") return PlayerState.hasTrack && SourceMenu.linkFor(PlayerState.currentTrack).length > 0
        if (id === "shuffle") return Player.radioStarting || Queue.count - Queue.currentIndex > 2
        if (id === "download") {
            const ct = PlayerState.currentTrack
            if (!PlayerState.hasTrack || !inLibrary || downloaded || Downloads.mark(ct.id) === "active") return false
            return SourceMenu.caps(ct, bar && bar.pluginSources ? bar.pluginSources : []).download
        }
        if (id === "lyrics") return PlayerState.hasTrack && !(bar && bar.lyricsMissing === true)
        if (id === "like" || id === "dislike") return Likes.playingId.length > 0 && Likes.mapRead
        if (id === "channel") return creator !== null
        if (id === "subscribe") return creator !== null && subs !== null
        return PlayerState.hasTrack
    }
    function press(id, key) {
        if (id === "channel") { CreatorNav.openCreator(creator); return }
        if (id === "subscribe") { CreatorMenu.toggleSubscription(subs, creator); return }
        const t = PlayerState.currentTrack
        if (id.startsWith("plugin:")) { const b = pluginOf(id); if (b) CommandMap.invoke(b.command); return }
        switch (id) {
        case "library":
            if (!t || !t.id) return
            if (inLibrary) Library.removeTrack(t.id, false); else Library.addTrack(t, false)
            refresh(); break
        case "radio": {
            const r = t && t.id ? SourceMenu.radioEntry(t, bar && bar.pluginSources ? bar.pluginSources : [], Player,
                                                        bar ? bar.stationList : undefined, typeof Settings !== "undefined" ? Settings.stationsMode : "") : null
            if (r) r.act()
            break
        }
        case "eq":    if (bar) bar.eqToggle(); break
        case "volume": if (bar && bar.volumeOpen) bar.volumeOpen(key || root); break
        case "queue": if (bar) bar.queueToggle(); break
        case "vis":   if (bar) bar.visToggle(); break
        case "shuffle": Player.shuffleQueue(); break
        case "repeat": PlayerState.repeat = [2, 0, 1][PlayerState.repeat] ?? 0; break
        case "lyrics": if (bar) bar.lyricsToggle(); break
        case "mini":  CommandMap.invoke("toggleCompact"); break
        case "download": if (t && t.id) Library.download(t.id); break
        case "link": {
            const u = SourceMenu.linkFor(t)
            if (u.length) WindowCtl.copyToClipboard(u)
            break
        }
        case "like":  if (Likes.mapRead) Likes.toggle(Likes.playingId, "LIKE"); break
        case "dislike": if (Likes.mapRead) Likes.toggle(Likes.playingId, "DISLIKE"); break
        }
    }

    Repeater {
        id: rep
        readonly property bool themeInstances: true
        model: root.ids
        delegate: Item {
            id: btn
            required property string modelData
            readonly property var plugin: root.pluginOf(modelData)
            readonly property bool shown: modelData.startsWith("plugin:") ? plugin !== null : !root.hides(modelData)
            readonly property bool on: root.enabledOf(modelData)
            readonly property bool countBlock: Theme.headerGrid && Theme.transportButtons === "button"
            width: shown ? root.size + (modelData === "queue" && Queue.count > 1
                                        ? (countBlock ? Theme.gridRule + root.size : count.implicitWidth + Theme.gap(4)) : 0) : 0
            height: root.size
            clip: true
            visible: width > 0.5
            Behavior on width { NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
            Image {
                visible: btn.plugin !== null
                x: (root.size - width) / 2
                anchors.verticalCenter: parent.verticalCenter
                width: root.size - 6; height: root.size - 6
                fillMode: Image.PreserveAspectFit
                smooth: true
                source: btn.plugin ? btn.plugin.icon : ""
                opacity: ma.containsMouse ? 1 : 0.75
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: Theme.motionFast; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
            }
            IconButton {
                id: glyph
                objectName: "barButton"
                barCell: true
                visible: btn.plugin === null
                x: (root.size - width) / 2
                anchors.verticalCenter: parent.verticalCenter
                name: root.glyphOf(btn.modelData); size: root.size - 8
                strokeWidth: btn.modelData === "queue" ? 2.5 : root.stroke
                ink: !btn.on ? "controlOff"
                   : root.activeOf(btn.modelData) ? (Theme.transportButtons === "button" ? "textOnActive" : "highlight")
                   : (ma.containsMouse ? "controlHover" : "control")
                framed: Theme.transportButtons === "button"
                active: btn.on && root.activeOf(btn.modelData)
                hovered: btn.on && ma.containsMouse
                pressed: btn.on && ma.pressed && ma.containsMouse
                frameWidth: root.size
            }
            Surface {
                visible: btn.countBlock && count.visible
                x: root.size + Theme.gridRule
                anchors.verticalCenter: parent.verticalCenter
                width: root.size; height: root.size
                role: Theme.faceOf("button", glyph.hovered, glyph.pressed, glyph.active, !glyph.enabled, false)
                FaceFade on color {}
            }
            InkText {
                id: count
                visible: btn.modelData === "queue" && Queue.count > 1
                x: btn.countBlock ? root.size + Theme.gridRule + Math.round((root.size - implicitWidth) / 2) : root.size + Theme.gap(4)
                anchors.verticalCenter: parent.verticalCenter
                text: Queue.count
                ink: btn.countBlock ? glyph.drawnInk : PlayerState.showPanel ? "highlight" : "textDim"
                font { pixelSize: Theme.fs(13); family: Theme.fontFamily; weight: Theme.weightBase }
            }
            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                acceptedButtons: btn.modelData === "volume" ? Qt.LeftButton | Qt.MiddleButton : Qt.LeftButton
                onPressed: (m) => { if (!btn.on) m.accepted = false }
                onClicked: (m) => {
                    if (!btn.on) return
                    if (m.button === Qt.MiddleButton) { if (root.bar && root.bar.volumeMute) root.bar.volumeMute() }
                    else root.press(btn.modelData, btn)
                }
                onContainsMouseChanged: if (containsMouse && btn.on && root.bar && root.bar.intent) root.bar.intent(btn.modelData)
            }
        }
    }
}

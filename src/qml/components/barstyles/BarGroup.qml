import QtQuick
import ".."
import "../.."
import "../barkeys.js" as Keys
import "../creatormenu.js" as CreatorMenu

// The bar buttons a document's cell names: library, radio, download, link,
// like and dislike act on the track, channel and subscribe on its creator, the
// rest on the app, and a plugin's button runs its command.
Row {
    id: root
    property var bar
    property string layout: "rows"
    property string side: "right"     // "left" or "right"
    property int size: Theme.ctl(22)
    property real stroke: 2
    spacing: Theme.gap(6)
    // the buttons, named outright by a document's cell; none otherwise
    property var explicitIds: null
    readonly property var ids: explicitIds !== null ? explicitIds : []
    // vis hides where its popup cannot be placed (WindowCtl.canPlaceWindows),
    // like and dislike where no account is signed in; while the layout is edited
    // every button shows. Hidden buttons stay in the row and fold to no width.
    property bool signedIn: Likes.signedIn || editing
    function hides(id) {
        if (Keys.buttonsFor([id], signedIn).length === 0) return true
        return id === "vis" && !editing && !!bar && bar.visAllowed === false
    }
    // the settings editor draws over the real buttons: every one shown,
    // and each says where it is
    readonly property bool customising: bar ? bar.customising === true : false
    readonly property bool editing: customising || Theme.arranging
    function rectOf(id, target) {
        for (let i = 0; i < rep.count; ++i) {
            const it = rep.itemAt(i)
            if (it && it.modelData === id) return it.mapToItem(target, 0, 0, it.width, it.height)
        }
        return null
    }

    // isInLibrary is a call, not a property, so it is re-asked whenever the
    // library or the track changes rather than bound and left stale.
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

    // the playing track's creator, as its menu's Go to channel and Subscribe name it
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
    // A plugin's button is one of these too: "plugin:<pluginId>.<id>", drawn
    // from the registry's icon and pressed through its command. One that
    // names a plugin not here is not drawn.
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
        // on the mini bar the queue is the popup, so it is never on where there is none
        case "queue": return PlayerState.showPanel && PlayerState.hasTrack
                             && !(bar && bar.miniActive === true && bar.visAllowed === false)
        case "vis":   return bar ? bar.visActive === true : false
        case "lyrics": return bar ? bar.lyricsActive === true : false
        // mini restores the full window, so it is never on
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
        if (id === "radio" || id === "link") return PlayerState.hasTrack && !localTrack
        // as the queue's own shuffle: a radio's queue comes with more than enough
        if (id === "shuffle") return Player.radioStarting || Queue.count - Queue.currentIndex > 2
        // as the track menu's Download: a library track not yet downloaded
        if (id === "download") return PlayerState.hasTrack && inLibrary && !downloaded
                                      && Downloads.mark(PlayerState.currentTrack.id) !== "active"
        if (id === "lyrics") return PlayerState.hasTrack && !(bar && bar.lyricsMissing === true)
        if (id === "like" || id === "dislike") return Likes.playingId.length > 0
        if (id === "channel") return creator !== null
        if (id === "subscribe") return creator !== null && subs !== null
        return PlayerState.hasTrack
    }
    // `key`: the item the volume's slider opens over
    function press(id, key) {
        // the creator's two act on what refreshCreator found, not the track
        if (id === "channel") { CreatorNav.openCreator(creator); return }
        if (id === "subscribe") { CreatorMenu.toggleSubscription(subs, creator); return }
        const t = PlayerState.currentTrack
        if (id.startsWith("plugin:")) { const b = pluginOf(id); if (b) CommandMap.invoke(b.command); return }
        switch (id) {
        case "library":
            if (!t || !t.id) return
            if (inLibrary) Library.removeTrack(t.id, false); else Library.addTrack(t, false)
            refresh(); break
        case "radio": if (t && t.id) Player.startRadio(t.id); break
        case "eq":    if (bar) bar.eqToggle(); break
        case "volume": if (bar && bar.volumeOpen) bar.volumeOpen(key || root); break
        case "queue": if (bar) bar.queueToggle(); break
        case "vis":   if (bar) bar.visToggle(); break
        case "shuffle": Player.shuffleQueue(); break
        // off, all, one: PlayerState counts 0 off, 1 one, 2 all
        case "repeat": PlayerState.repeat = [2, 0, 1][PlayerState.repeat] ?? 0; break
        case "lyrics": if (bar) bar.lyricsToggle(); break
        case "mini":  CommandMap.invoke("toggleCompact"); break
        case "download": if (t && t.id) Library.download(t.id); break
        case "link":  if (t && t.id) WindowCtl.copyToClipboard("https://www.youtube.com/watch?v=" + t.id); break
        case "like":  Likes.toggle(Likes.playingId, "LIKE"); break
        case "dislike": Likes.toggle(Likes.playingId, "DISLIKE"); break
        }
    }

    Repeater {
        id: rep
        readonly property bool themeInstances: true   // the buttons the cell names, each once
        model: root.ids
        delegate: Item {
            id: btn
            required property string modelData
            // The visualizer cell is marked `"mini": true` and Theme.stripMini keeps it
            // out of documents it does not belong in; a plugin's button draws only if its
            // plugin is loaded.
            readonly property var plugin: root.pluginOf(modelData)
            readonly property bool shown: modelData.startsWith("plugin:") ? plugin !== null : !root.hides(modelData)
            readonly property bool on: root.enabledOf(modelData)
            // ruled framed keys (headerGrid): the count is a key-sized square of its own, a rule apart
            readonly property bool countBlock: Theme.headerGrid && Theme.transportButtons === "button"
            width: shown ? root.size + (modelData === "queue" && Queue.count > 1
                                        ? (countBlock ? Theme.gridRule + root.size : count.implicitWidth + Theme.gap(4)) : 0) : 0
            height: root.size
            clip: true
            visible: width > 0.5
            Behavior on width { NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
            Image {   // a plugin's icon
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
                // centred in the button's square; the queue's count sits
                // beside that square, not beside the glyph
                x: (root.size - width) / 2
                anchors.verticalCenter: parent.verticalCenter
                name: root.glyphOf(btn.modelData); size: root.size - 8
                strokeWidth: btn.modelData === "queue" ? 2.5 : root.stroke
                ink: !btn.on ? "controlOff"
                   : root.activeOf(btn.modelData) ? (Theme.transportButtons === "button" ? "textOnActive" : "highlight")
                   : (ma.containsMouse ? "controlHover" : "control")
                framed: Theme.transportButtons === "button"
                active: btn.on && root.activeOf(btn.modelData)
                // off — no track, or a radio on a local file: the face stays
                // flat and the glyph does not sink
                hovered: btn.on && ma.containsMouse
                // held only while the pointer is on it: dragged off, face and ink rest together
                pressed: btn.on && ma.pressed && ma.containsMouse
                frameWidth: root.size
            }
            Surface {   // the count's square: the queue key's face in its state
                visible: btn.countBlock && count.visible
                x: root.size + Theme.gridRule
                anchors.verticalCenter: parent.verticalCenter
                width: root.size; height: root.size
                role: Theme.faceOf("button", glyph.hovered, glyph.pressed, glyph.active, !glyph.enabled, false)
                FaceFade on color {}
            }
            InkText {   // the queue's count, beside it; in its square, centred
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
                // the volume key's middle click mutes and gives the level back
                acceptedButtons: btn.modelData === "volume" ? Qt.LeftButton | Qt.MiddleButton : Qt.LeftButton
                onPressed: (m) => { if (!btn.on) m.accepted = false }
                onClicked: (m) => {
                    if (!btn.on) return
                    if (m.button === Qt.MiddleButton) { if (root.bar && root.bar.volumeMute) root.bar.volumeMute() }
                    else root.press(btn.modelData, btn)
                }
                // a pointer resting on a key: what it opens is built ahead (Low)
                onContainsMouseChanged: if (containsMouse && btn.on && root.bar && root.bar.intent) root.bar.intent(btn.modelData)
            }
        }
    }
}

import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "songeditor.js" as SE
import "../errortext.js" as ErrorText
import "../sourcemenu.js" as SourceMenu

MeloWindow {
    id: editor
    width: 580
    height: 440
    minimumWidth: 480
    minimumHeight: 360
    themeScope: "tags"
    heading: "Edit song"
    title: "melo song"
    flags: Qt.Dialog | Qt.FramelessWindowHint

    GlassCondition { id: glass }
    function applyGlass() {
        if (typeof WindowCtl === "undefined") return
        const on = glass.wanted
        WindowCtl.setBlurRadius(Theme.windowRadius)
        WindowCtl.setBlurBehind(editor, on)
        WindowCtl.setBackgroundContrast(editor, on, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: if (visible) { applyGlass(); requestActivate() }

    property string trackId
    property var track: null
    property var facts: null
    property var draft: ({})
    property string tab: "names"
    property string artFile: ""
    property string fLink
    property string linkWas
    property string linkError
    property string fileName
    property string fileError
    readonly property bool isLocal: trackId.startsWith("local-")
    readonly property bool isPlugin: !!(track && track.source && track.source !== "youtube")
    readonly property color face: Theme.roleColour(Theme.hasPage ? "page" : "window")
    signal settingsWanted()

    property var sources: []
    function sourceName(id) {
        for (const x of sources || []) if (x && x.id === id && x.name) return String(x.name)
        return ""
    }
    function languageName(lang) {
        const n = Qt.locale(lang).nativeLanguageName
        return n && lang ? n.charAt(0).toUpperCase() + n.slice(1) : lang || "Other"
    }
    property var openUrl: (url) => Qt.openUrlExternally(url)
    property var copyText: (text) => WindowCtl.copyToClipboard(text)

    function openFor(id) {
        trackId = id
        facts = null; track = null; draft = ({}); artFile = ""; lookupBusy = false; lookupError = ""
        pictures = []; checking = ({}); checked = ({}); audioLink = ""; audioError = ""; videoLink = ""; videoError = ""; copyError = ""
        tab = "names"
        sidecar.rpc("metadata/get", { videoId: id }, (r) => {
            if (!r.ok || !r.result) return
            const t = r.result
            editor.track = t
            fLink = (t.source && t.source !== "youtube") ? (t.pageUrl || "") : SourceMenu.youtubeWatchUrl(editor.isLocal ? (t.youtubeId || "") : t.id)
            linkWas = fLink; linkError = ""
            fileName = t.downloaded && t.fileName ? t.fileName : ""; fileError = ""
            editor.reload()
            editor.visible = true
        })
    }
    function reload() {
        sidecar.rpc("song/facts", { trackId: editor.trackId }, (r) => { if (r.ok) editor.facts = r.result })
    }

    function shownOf(field) { return SE.shown(facts, draft, field) }
    function textOf(field) { return SE.text(facts, draft, field) }
    function fromOf(field) { return SE.fromLabel(facts, draft, field, sourceName) }
    function pick(field, o) { draft = SE.picked(draft, field, o.pick) }
    function type(field, text) { draft = SE.customised(draft, field, text) }
    function typed(field) {
        const d = draft[field]
        if (d && d.custom !== undefined && !d.custom.trim().length) draft = SE.unset(draft, field)
    }

    function ok() {
        const list = SE.calls(trackId, facts, draft)
        if (typeof Player !== "undefined" && PlayerState.hasTrack && PlayerState.currentTrack.id === trackId) Player.showNamesNow()
        if (artFile.length) list.push(["metadata/save", { videoId: trackId, metadata: { source: "manual", customArtFile: artFile, artSource: "custom" } }])
        const finish = () => {
            const step = (i) => {
                if (i >= list.length) { editor.visible = false; return }
                sidecar.rpc(list[i][0], list[i][1], () => step(i + 1))
            }
            step(0)
        }
        if (!isLocal || fLink.trim() === linkWas.trim()) { finish(); return }
        sidecar.rpc("library/setYoutubeLink", { videoId: trackId, link: fLink }, (r) => {
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { linkError = (res && res.error) || r.error || "could not link"; tab = "copies"; return }
            finish()
        })
    }
    property bool lookupBusy: false
    property string lookupError: ""
    function lookup() {
        lookupBusy = true; lookupError = ""
        sidecar.rpc("song/lookup", { trackId: editor.trackId }, (r) => {
            editor.lookupBusy = false
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { editor.lookupError = (res && res.error) || r.error || "No results found"; return }
            editor.lookupError = res.error || (res.found ? "" : "No results found")
            editor.reload()
        }, 180000)
    }
    function tagFile(mode) {
        sidecar.rpc("library/retagFiles", { mode: mode, ids: [editor.trackId] }, () => {
            sidecar.rpc("metadata/get", { videoId: editor.trackId }, (r) => { if (r.ok && r.result) editor.track = r.result })
        })
    }
    function cancel() { draft = ({}); artFile = ""; visible = false }
    function linkMenu(row, x, y) {
        const p = row.mapToItem(null, x, y)
        pickMenu.openAt(editor, p.x, p.y, [{ label: "Copy link", act: () => editor.copyText(row.link) }])
    }

    property var player: typeof Player !== "undefined" ? Player : null
    property var pictures: []
    readonly property var videos: pictures.filter((p) => p.kind === "link" || p.key.indexOf("file:") === 0)
    readonly property var videoOptions: SourceMenu.pictureOptions(pictures.filter((p) => !p.state),
        (key) => { const c = facts ? facts.copies.find((x) => x.key === key) : null
                   return c ? SE.originName(c.source || key.slice(0, key.indexOf(":")), sourceName) : "" }, "Music video")
        .map((o) => { const p = pictures.find((x) => x.key === o.key)
                      return p && p.name && (p.kind === "link" || p.key.indexOf("file:") === 0) ? Object.assign({}, o, { label: p.name }) : o })
    property string audioLink
    property bool audioBusy: false
    property string audioError
    property string videoLink
    property bool videoBusy: false
    property string videoError
    property string copyError
    property var checking: ({})
    property var checked: ({})
    onTabChanged: if (tab === "copies") readPictures()

    function readPictures() {
        if (!track) return
        const id = trackId
        sidecar.rpc("song/pictures", { track: track }, (r) => {
            if (id !== editor.trackId) return
            const ps = r.ok && r.result && r.result.pictures ? Array.from(r.result.pictures) : null
            if (ps) editor.pictures = ps
        })
    }
    function songChanged() {
        reload()
        if (player) player.dropPrefetch()
    }
    function addAudio() {
        const url = audioLink.trim()
        if (!url.length || audioBusy || !track) return
        audioBusy = true; audioError = ""
        const id = trackId
        sidecar.rpc("song/addCopy", { track: track, url: url }, (r) => {
            if (id !== editor.trackId) return
            editor.audioBusy = false
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { editor.audioError = ErrorText.addLink((res && res.error) || r.error, false).text; return }
            editor.audioLink = ""
            editor.songChanged()
        }, 60000)
    }
    function addAudioFile(path) {
        audioBusy = true; audioError = ""
        const id = trackId
        sidecar.rpc("song/addFile", { track: track, path: path }, (r) => {
            if (id !== editor.trackId) return
            editor.audioBusy = false
            const res = r.ok ? r.result : null
            const why = (res && res.error) || r.error
            if (!res || !res.ok) { editor.audioError = why === "notALink" ? ErrorText.metadataFile("cannot be read").text : ErrorText.addLink(why, false).text; return }
            editor.songChanged()
        })
    }
    function addVideo() {
        const url = videoLink.trim()
        if (!url.length || videoBusy || !track) return
        videoBusy = true; videoError = ""
        const id = trackId
        sidecar.rpc("song/addVideo", { track: track, url: url }, (r) => {
            if (id !== editor.trackId) return
            editor.videoBusy = false
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { editor.videoError = ErrorText.addLink((res && res.error) || r.error, true).text; return }
            editor.videoLink = ""
            editor.check(res.key)
        }, 60000)
    }
    function addVideoFile(path) {
        if (!track) return
        videoError = ""
        const id = trackId
        sidecar.rpc("song/addVideoFile", { track: track, path: path }, (r) => {
            if (id !== editor.trackId) return
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { editor.videoError = ErrorText.localVideo((res && res.error) || r.error).text; return }
            editor.check(res.key)
        })
    }
    function check(key) {
        const c = Object.assign({}, checking); c[key] = true; checking = c
        const d = Object.assign({}, checked); delete d[key]; checked = d
        readPictures()
        if (player) player.checkVideo(track, key)
    }
    function removeCopy(key) {
        copyError = ""
        const id = trackId
        sidecar.rpc("song/separate", { track: track, copy: key }, (r) => {
            if (id !== editor.trackId) return
            const ok = r.ok && r.result && r.result.ok
            if (!ok) { editor.copyError = ErrorText.copies(r.error, "separate").text; return }
            editor.songChanged()
        })
    }
    function removeVideo(key) {
        const id = trackId
        sidecar.rpc("song/videoUnlink", { track: track, key: key }, (r) => {
            if (id !== editor.trackId) return
            const d = Object.assign({}, editor.checked); delete d[key]; editor.checked = d
            editor.readPictures()
        })
    }
    function pickVideo(key) {
        if (player) player.pictureFrom(track, key, true)
        pictures = pictures.map((p) => Object.assign({}, p, { kept: p.key === key }))
    }
    function syncOf(p) {
        if (checking[p.key]) return "Checking…"
        if (p.state === "unmatched") return "No match"
        if (p.state === "tooLong") return "Too long"
        return p.map && p.map.length ? "In sync" : "Not synced"
    }
    Connections {
        target: editor.player
        function onVideoChecked(id, key, state, error) {
            if (id !== editor.trackId) return
            const c = Object.assign({}, editor.checking); delete c[key]; editor.checking = c
            const d = Object.assign({}, editor.checked); d[key] = { state: state, error: error }; editor.checked = d
            editor.readPictures()
        }
    }
    Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onNotified(method, params) {
            if (method === "song/copiesChanged" && editor.visible && editor.facts && params.songId === editor.facts.songId) editor.reload()
        }
    }
    function reset() { draft = SE.cleared(facts) }

    QtObject {
        id: artDialog
        function open() { Portal.openFile("song-art", "Choose cover art", "Images", ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.avif"], false) }
    }
    QtObject {
        id: audioDialog
        function open() {
            Portal.openFile("song-audio", "Choose the audio file", "Audio",
                            ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav", "*.wv", "*.aif", "*.aiff"], false)
        }
    }
    QtObject {
        id: addAudioDialog
        function open() {
            Portal.openFile("song-add-audio", "Choose the audio file", "Audio",
                            ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav", "*.wv", "*.aif", "*.aiff"], false)
        }
    }
    QtObject {
        id: videoDialog
        function open() {
            Portal.openFile("song-video", "Choose a video", "Video",
                            ["*.mp4", "*.m4v", "*.mkv", "*.webm", "*.mov", "*.avi", "*.ogv", "*.mpg", "*.mpeg", "*.ts", "*.wmv", "*.flv"], false)
        }
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            if (!paths.length) return
            if (tag === "song-art")
                sidecar.rpc("metadata/importArtFile", { videoId: editor.trackId, path: paths[0] }, (r) => {
                    if (r.ok && r.result && r.result.ok) editor.artFile = r.result.artFile
                })
            else if (tag === "song-video") editor.addVideoFile(paths[0])
            else if (tag === "song-add-audio") editor.addAudioFile(paths[0])
            else if (tag === "song-audio") {
                editor.fileError = ""
                sidecar.rpc("library/replaceFile", { videoId: editor.trackId, path: paths[0] }, (r) => {
                    const res = r.ok ? r.result : null
                    if (!res || !res.ok) { editor.fileError = (res && res.error) || r.error || "could not use that file"; return }
                    sidecar.rpc("metadata/get", { videoId: editor.trackId }, (g) => { if (g.ok && g.result) editor.fileName = g.result.fileName || "" })
                })
            }
        }
    }

    Item {
        parent: editor.body
        anchors.fill: parent

        Item {
            id: tabsBar
            width: parent.width
            height: Theme.tabHeight + Theme.gap(8)
            Row {
                id: tabsRow
                objectName: "songEditorTabs"
                x: Theme.inset("dialog", "left")
                anchors.verticalCenter: parent.verticalCenter
                height: Theme.tabHeight
                spacing: Theme.stripGap(Theme.gap(Theme.pageTabGap), "tabFace")
                activeFocusOnTab: true
                onActiveFocusChanged: if (activeFocus) {
                    const open = children.find((c) => c.key === editor.tab)
                    if (open) open.forceActiveFocus(Qt.TabFocusReason)
                }
                function step(from, by) {
                    const tabs = children.filter((c) => c.key !== undefined && c.visible)
                    const to = tabs[tabs.indexOf(from) + by]
                    if (!to) return
                    editor.tab = to.key
                    to.forceActiveFocus(Qt.TabFocusReason)
                }
                component ETab: SelectTab {
                    property string key
                    objectName: "songTab_" + key
                    readonly property string themeScope: "tags.tab." + key
                    readonly property string themeLabel: label + " tab"
                    active: editor.tab === key
                    hover: etMa.containsMouse; pressed: etMa.pressed
                    style: Theme.pageTabs
                    fontSize: 12
                    squeeze: tabsFit.fit.squeeze
                    textRoom: tabsFit.roomOf(this)
                    width: tabsFit.widthOf(this)
                    height: parent.height
                    MouseArea { id: etMa; anchors.fill: parent; hoverEnabled: true; onClicked: editor.tab = parent.key }
                    Keys.onPressed: (e) => {
                        if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
                        if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) { e.accepted = true; editor.tab = key }
                        else if (e.key === Qt.Key_Left || e.key === Qt.Key_Right) { e.accepted = true; tabsRow.step(this, e.key === Qt.Key_Right ? 1 : -1) }
                    }
                }
                ETab { key: "names"; label: "Names" }
                ETab { key: "release"; label: "Release" }
                ETab { key: "artwork"; label: "Artwork" }
                ETab { key: "identifiers"; label: "Identifiers" }
                ETab { key: "copies"; label: "Copies" }
                ETab { key: "sound"; label: "Sound" }
            }
            WordFit {
                id: tabsFit
                strip: tabsRow
                fontSize: 12
                room: tabsBar.width - tabsRow.x - Theme.inset("dialog", "right")
            }
            Rule { role: "divider"; anchors.bottom: parent.bottom; width: parent.width; height: 1 }
        }

        Flickable {
            id: flick
            objectName: "songEditorFlick"
            anchors.top: tabsBar.bottom
            anchors.bottom: footer.top
            anchors.left: parent.left; anchors.right: parent.right
            anchors.leftMargin: Theme.inset("dialog", "left") - editor.ringRoom
            anchors.rightMargin: Theme.inset("dialog", "right") - editor.ringRoom
            anchors.topMargin: Theme.gap(8) - editor.ringRoom
            contentHeight: pages.implicitHeight + 2 * editor.ringRoom
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            Column {
                id: pages
                x: editor.ringRoom; y: editor.ringRoom
                width: flick.width - 2 * editor.ringRoom
                spacing: 0

                InlineError {
                    readonly property string themeScope: "tags.lookupError"
                    visible: editor.lookupError.length > 0 && (editor.tab === "names" || editor.tab === "release")
                    width: Math.min(implicitWidth, pages.width); height: visible ? implicitHeight + Theme.gap(6) : 0
                    face: editor.face
                    message: editor.lookupError.length ? ErrorText.lookup(editor.lookupError) : ""
                }

                Column {
                    objectName: "songPage_names"
                    width: parent.width
                    visible: editor.tab === "names"
                    spacing: Theme.gap(6)
                    Repeater {
                        model: ["title", "artist", "album"]
                        delegate: Column {
                            id: nameField
                            required property string modelData
                            width: pages.width
                            FieldRow { field: nameField.modelData; scope: "tags." + nameField.modelData }
                            Repeater {
                                model: SE.nameRows(editor.facts, nameField.modelData, editor.languageName)
                                delegate: FactRow {
                                    required property var modelData
                                    objectName: "name_" + nameField.modelData + "_" + modelData.key
                                    label: modelData.label
                                    value: [...new Set(modelData.names.map((n) => n.value))].join("  ·  ")
                                    detail: [...new Set(modelData.names.map((n) => SE.originName(n.origin, editor.sourceName)))].join(", ")
                                    indent: true
                                }
                            }
                        }
                    }
                }

                Column {
                    objectName: "songPage_release"
                    width: parent.width
                    visible: editor.tab === "release"
                    Repeater {
                        model: ["album", "album_artist", "track", "disc", "year", "genre"]
                        delegate: FieldRow { required property string modelData; field: modelData; scope: "tags." + modelData.replace("_a", "A") }
                    }
                }

                Item {
                    objectName: "songPage_artwork"
                    width: parent.width
                    height: Math.max(artBox.height, artRows.height)
                    visible: editor.tab === "artwork"
                    Skeleton {
                        id: artBox
                        objectName: "artSkeleton"
                        width: Math.min(Theme.ctl(180), pages.width * 0.45); height: width; radius: Theme.radii.medium
                        shimmer: art.status === Image.Loading
                        loading: shimmer
                        needed: art.status !== Image.Ready
                        picture: art
                        Image {
                            id: art
                            objectName: "artPicture"
                            anchors.fill: parent
                            fillMode: Image.PreserveAspectCrop
                            asynchronous: true
                            source: {
                                if (editor.artFile.length) return WindowCtl.fileUrl(Settings.downloadPath + "/albumart/" + editor.artFile)
                                const d = editor.draft.art, f = SE.factsOf(editor.facts, "art")
                                const s = editor.shownOf("art")
                                if (s && (d || (f && (f.chosen || f.custom)))) return s.value
                                const own = typeof Library === "undefined" ? "" : Library.playable(editor.trackId).thumbnail || ""
                                return own || (s ? s.value : "")
                            }
                            opacity: status === Image.Ready ? 1 : 0
                            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                        }
                    }
                    Column {
                        id: artRows
                        anchors.left: artBox.right; anchors.leftMargin: Theme.gap(12); anchors.right: parent.right
                        ChooserRow { field: "art"; label: "From"; scope: "tags.art"; width: parent.width }
                        ButtonRow { label: "File"; value: editor.artFile; action: "Choose…"; width: parent.width; labelW: Theme.sp(56)
                                    onAct: artDialog.open() }
                    }
                }

                Column {
                    objectName: "songPage_identifiers"
                    width: parent.width
                    visible: editor.tab === "identifiers"
                    Repeater {
                        model: editor.facts ? editor.facts.keys.filter((k) => !SE.keyDropped(editor.draft, k)) : []
                        delegate: Column {
                            id: keyRow
                            required property var modelData
                            readonly property string page: SE.keyPage(modelData.kind, modelData.value)
                            width: pages.width
                            ButtonRow {
                                label: SE.keyLabel(keyRow.modelData.kind)
                                value: keyRow.modelData.value
                                detail: SE.originName(keyRow.modelData.source, editor.sourceName)
                                action: "Remove"
                                onAct: editor.draft = SE.dropKey(editor.draft, keyRow.modelData.kind, keyRow.modelData.value)
                            }
                            LinkRow { objectName: "keyPage_" + keyRow.modelData.kind; visible: keyRow.page.length > 0; indent: true
                                      label: "Page"; url: keyRow.page }
                        }
                    }
                    FactRow { visible: !!editor.facts && !editor.facts.keys.length; label: "Keys"; value: "None" }
                    Repeater {
                        model: SE.pageRows(editor.facts, editor.draft, editor.sourceName)
                        delegate: LinkRow {
                            required property var modelData
                            label: modelData.label
                            url: modelData.url
                        }
                    }
                }

                Column {
                    objectName: "songPage_copies"
                    width: parent.width
                    visible: editor.tab === "copies"
                    Repeater {
                        model: editor.facts ? editor.facts.copies : []
                        delegate: ButtonRow {
                            required property var modelData
                            objectName: "copy_" + modelData.key
                            link: modelData.url || ""
                            label: SE.originName(modelData.source || modelData.key.slice(0, modelData.key.indexOf(":")), editor.sourceName)
                            value: modelData.title || modelData.key.slice(modelData.key.indexOf(":") + 1)
                            detail: [SE.linkLabel(modelData.link), SE.soundLabel(modelData.sound)].concat(modelData.why).filter((x) => x).join("  ·  ")
                            action: SE.linkLabel(modelData.link).length ? "Remove" : ""
                            onAct: editor.removeCopy(modelData.key)
                        }
                    }
                    InlineError {
                        objectName: "copyError"
                        width: Math.min(implicitWidth, pages.width); height: implicitHeight
                        face: editor.face
                        message: editor.copyError
                    }
                    AddRow {
                        objectName: "addAudio"
                        label: "Add audio"; scope: "tags.addAudio"
                        text: editor.audioLink; busy: editor.audioBusy
                        onEdited: (v) => { editor.audioLink = v; editor.audioError = "" }
                        onAdd: editor.addAudio()
                        onFile: addAudioDialog.open()
                    }
                    InlineError {
                        objectName: "audioError"
                        width: Math.min(implicitWidth, pages.width); height: implicitHeight
                        face: editor.face
                        message: editor.audioError
                    }
                    InputRow {
                        label: editor.isPlugin ? "Page link" : "YouTube link"; scope: "tags.youtube"
                        visible: !editor.isPlugin || editor.fLink.length > 0
                        text: editor.fLink; readOnly: !editor.isLocal
                        onEdited: (v) => { editor.fLink = v; editor.linkError = "" }
                    }
                    InlineError {
                        objectName: "linkError"
                        readonly property var t: editor.linkError.length ? ErrorText.metadataLink(editor.linkError) : null
                        width: Math.min(implicitWidth, pages.width); height: implicitHeight
                        face: editor.face
                        message: t ? t.text : ""
                    }
                    ButtonRow { label: "File"; value: editor.fileName.length ? editor.fileName : "Not downloaded"; action: "Replace…"
                                onAct: audioDialog.open() }
                    InlineError {
                        objectName: "fileError"
                        readonly property var t: editor.fileError.length ? ErrorText.metadataFile(editor.fileError) : null
                        width: Math.min(implicitWidth, pages.width); height: implicitHeight
                        face: editor.face
                        message: t ? t.text : ""
                    }

                    Heading { text: "Video" }
                    Repeater {
                        model: editor.videos
                        delegate: Column {
                            id: vrow
                            required property var modelData
                            readonly property var answer: editor.checked[modelData.key] || null
                            readonly property var failure: editor.checking[modelData.key] ? null
                                : modelData.state ? ErrorText.videoCheck(modelData.state, "")
                                : answer && answer.state !== "linked" ? ErrorText.videoCheck(answer.state, answer.error) : null
                            width: pages.width
                            ButtonRow {
                                objectName: "video_" + vrow.modelData.key
                                link: vrow.modelData.url || ""
                                label: vrow.modelData.key.indexOf("file:") === 0 ? "File" : SE.originName(vrow.modelData.source, editor.sourceName)
                                value: vrow.modelData.name || vrow.modelData.key.slice(vrow.modelData.key.lastIndexOf(":") + 1)
                                detail: editor.syncOf(vrow.modelData)
                                action: "Remove"
                                onAct: editor.removeVideo(vrow.modelData.key)
                            }
                            InlineError {
                                objectName: "videoCheckError"
                                width: Math.min(implicitWidth, pages.width); height: implicitHeight
                                face: editor.face
                                message: vrow.failure ? vrow.failure.text : ""
                            }
                        }
                    }
                    Item {
                        objectName: "playVideoFrom"
                        readonly property string themeScope: "tags.videoFrom"
                        visible: editor.videoOptions.length > 1
                        width: pages.width; height: visible ? editor.rowH : 0
                        RowLabel { id: vfl; text: "Play video from"; width: Math.max(editor.labelW, implicitWidth) }
                        SelectHead {
                            id: vfc
                            objectName: "videoFrom"
                            anchors.left: vfl.right; anchors.leftMargin: Theme.gap(6); anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            label: (editor.videoOptions.find((o) => o.on) || { label: "Auto" }).label
                            menu: pickMenu
                            onClicked: {
                                const rows = editor.videoOptions.map((o) => ({ label: o.label, check: o.on, act: () => editor.pickVideo(o.key) }))
                                const p = vfc.mapToItem(null, vfc.width, vfc.height)
                                pickMenu.openAt(editor, Math.max(0, p.x - pickMenu.fitWidth(rows)), p.y, rows, vfc)
                            }
                        }
                    }
                    AddRow {
                        objectName: "addVideo"
                        label: "Add video"; scope: "tags.addVideo"
                        text: editor.videoLink; busy: editor.videoBusy
                        onEdited: (v) => { editor.videoLink = v; editor.videoError = "" }
                        onAdd: editor.addVideo()
                        onFile: videoDialog.open()
                    }
                    InlineError {
                        objectName: "videoError"
                        width: Math.min(implicitWidth, pages.width); height: implicitHeight
                        face: editor.face
                        message: editor.videoError
                    }
                }

                Column {
                    objectName: "songPage_sound"
                    width: parent.width
                    visible: editor.tab === "sound"
                    readonly property var q: editor.track ? editor.track.fileQuality || editor.track.streamQuality || null : null
                    FactRow { label: "Format"; value: parent.q && parent.q.codec ? String(parent.q.codec).toUpperCase() + (parent.q.bitrate ? "  ·  " + parent.q.bitrate + " kbps" : "") : "Unknown" }
                    FactRow { label: "Loudness"; value: parent.q && parent.q.loudness !== undefined ? parent.q.loudness.toFixed(1) + " LUFS" : "Unknown" }
                    FactRow { label: "Peak"; value: parent.q && parent.q.peak !== undefined ? (20 * Math.log(parent.q.peak) / Math.LN10).toFixed(1) + " dB" : "Unknown" }
                    Item {
                        objectName: "fileNamesRow"
                        readonly property string themeScope: "tags.fileNames"
                        readonly property bool shown: !!editor.track && !!editor.track.fileNames
                        visible: editor.fileName.length > 0 && !editor.isLocal && !(editor.track && editor.track.ownFile)
                        width: pages.width; height: visible ? editor.rowH : 0
                        RowLabel { id: fnl; text: "File names"; width: Math.max(editor.labelW, implicitWidth) }
                        SelectHead {
                            id: fnc
                            objectName: "fileNames"
                            anchors.left: fnl.right; anchors.leftMargin: Theme.gap(6); anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            label: parent.shown ? "Shown" : "Original"
                            menu: pickMenu
                            onClicked: {
                                const on = parent.shown
                                const rows = [{ label: "Original", check: !on, act: () => editor.tagFile("original") },
                                              { label: "Shown", check: on, act: () => editor.tagFile("shown") }]
                                const p = fnc.mapToItem(null, fnc.width, fnc.height)
                                pickMenu.openAt(editor, Math.max(0, p.x - pickMenu.fitWidth(rows)), p.y, rows, fnc)
                            }
                        }
                    }
                    VideoDelayRow {
                        readonly property string themeScope: "tags.videoDelay"
                        visible: typeof Library !== "undefined" && !!(Library.videoGen, Library.videoInfo(editor.trackId) || {}).linked
                        width: pages.width
                        trackId: editor.trackId
                        face: editor.face
                    }
                }
            }
        }

        Item {
            id: footer
            anchors.bottom: parent.bottom
            anchors.left: parent.left; anchors.right: parent.right
            anchors.leftMargin: Theme.inset("dialog", "left"); anchors.rightMargin: Theme.inset("dialog", "right")
            anchors.bottomMargin: Theme.inset("dialog", "bottom")
            height: Theme.btnH + Theme.gap(8)
            Row {
                spacing: Theme.gap(8)
                anchors.left: parent.left; anchors.bottom: parent.bottom
                PushButton { objectName: "songLookup"; readonly property string themeScope: "tags.lookup"; readonly property string themeLabel: "Lookup"
                             label: editor.lookupBusy ? "Looking up…" : "Look up"; pad: 20; enabled: !editor.lookupBusy
                             onClicked: editor.lookup() }
                PushButton { objectName: "songReset"; readonly property string themeScope: "tags.clear"; label: "Reset"; pad: 20
                             onClicked: editor.reset() }
            }
            Row {
                spacing: Theme.gap(8)
                anchors.right: parent.right; anchors.bottom: parent.bottom
                PushButton { objectName: "songCancel"; readonly property string themeScope: "tags.cancel"; label: "Cancel"; pad: 20
                             onClicked: editor.cancel() }
                PushButton { objectName: "songOk"; readonly property string themeScope: "tags.save"; label: "OK"; pad: 20; accent: true
                             onClicked: editor.ok() }
            }
        }
    }

    DropMenu { id: pickMenu }

    readonly property real rowH: Math.max(30, Theme.btnH + Theme.gap(6))
    readonly property real labelW: Theme.sp(96)
    readonly property real chooserW: Theme.ctl(112)
    readonly property real ringRoom: Theme.focusRingOn ? Math.max(0, Theme.focusRingOffset + Theme.focusRingWidth) + 1 : 1
    readonly property real actionW: Math.max(widthReplace.implicitWidth, widthChoose.implicitWidth, widthRemove.implicitWidth,
                                             widthFile.implicitWidth)
    readonly property real addW: Math.max(widthAdd.implicitWidth, widthChecking.implicitWidth)
    PushButton { id: widthReplace; parent: editor.body; visible: false; label: "Replace…"; pad: 16 }
    PushButton { id: widthFile; parent: editor.body; visible: false; label: "File…"; pad: 16 }
    PushButton { id: widthAdd; parent: editor.body; visible: false; label: "Add"; pad: 16 }
    PushButton { id: widthChecking; parent: editor.body; visible: false; label: "Checking…"; pad: 16 }
    PushButton { id: widthChoose; parent: editor.body; visible: false; label: "Choose…"; pad: 16 }
    PushButton { id: widthRemove; parent: editor.body; visible: false; label: "Remove"; pad: 16 }

    component RowLabel: InkText {
        width: editor.labelW
        anchors.verticalCenter: parent.verticalCenter
        elide: Text.ElideRight
        ink: "textDim"
        step: Theme.stepSet("settingsLabel") ? "settingsLabel@11" : ""
        font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
               weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal }
    }
    component Chooser: SelectHead {
        id: ch
        property string field
        objectName: "from_" + field
        label: editor.fromOf(field)
        ink: label === "None" ? "textDim" : "text"
        menu: pickMenu
        enabled: SE.menuRows(editor.facts, editor.draft, field, editor.sourceName).length > 0
        onClicked: {
            const rows = SE.menuRows(editor.facts, editor.draft, ch.field, editor.sourceName).map((r) =>
                r.heading ? { label: r.label, heading: true }
                          : { label: r.label, check: r.check, rule: r.rule === true, act: () => editor.pick(ch.field, { pick: r.pick }) })
            const p = ch.mapToItem(null, ch.width, ch.height)
            pickMenu.openAt(editor, Math.max(0, p.x - pickMenu.fitWidth(rows)), p.y, rows, ch)
        }
    }
    component FieldRow: Item {
        id: fr
        property string field
        property string scope
        readonly property string themeScope: scope
        readonly property string themeLabel: SE.label(field)
        readonly property var s: editor.shownOf(field)
        readonly property string fieldText: box.text
        readonly property bool numeric: field === "track" || field === "disc" || field === "year"
        objectName: "pick_" + field
        width: pages.width
        height: editor.rowH
        RowLabel { id: frl; text: SE.label(fr.field) }
        InputField {
            id: boxFace
            textInput: box
            anchors.left: frl.right; anchors.leftMargin: Theme.gap(6)
            anchors.right: frc.left; anchors.rightMargin: Theme.gap(6)
            height: Theme.btnH
            anchors.verticalCenter: parent.verticalCenter
            radius: Theme.radii.medium
            TextInput {
                id: box
                objectName: "box_" + fr.field
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                activeFocusOnTab: true
                selectByMouse: true
                validator: fr.numeric ? digits : null
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                text: editor.textOf(fr.field)
                onTextEdited: editor.type(fr.field, text)
                onEditingFinished: editor.typed(fr.field)
                Keys.onEscapePressed: (e) => { if (editor.draft[fr.field] && editor.draft[fr.field].custom !== undefined) { e.accepted = true; editor.draft = SE.unset(editor.draft, fr.field) } else e.accepted = false }
                RegularExpressionValidator { id: digits; regularExpression: /[0-9]{0,4}/ }
            }
        }
        Chooser { id: frc; field: fr.field; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; width: editor.chooserW }
    }
    component ChooserRow: Item {
        id: cr
        property string field
        property alias label: crl.text
        property string scope
        readonly property string themeScope: scope
        objectName: "pick_" + field
        height: editor.rowH
        RowLabel { id: crl; width: Theme.sp(56) }
        Chooser { field: cr.field; anchors.left: crl.right; anchors.leftMargin: Theme.gap(6); anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter }
    }
    component FactRow: Item {
        property alias label: frl.text
        property string value
        property string detail
        property bool indent: false
        width: pages.width
        height: indent ? Math.max(24, editor.rowH - Theme.gap(8)) : editor.rowH
        RowLabel { id: frl; x: parent.indent ? Theme.gap(12) : 0; width: editor.labelW - x; ink: "textDim" }
        InkText {
            anchors.left: frl.right; anchors.leftMargin: Theme.gap(parent.indent ? 14 : 6)
            anchors.right: frd.left; anchors.rightMargin: Theme.gap(6)
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
            text: parent.value
            ink: parent.indent ? "textDim" : "text"
            font { pixelSize: Theme.fs(parent.indent ? 11 : 12); family: Theme.fontFamily; capitalization: Theme.contentCaps }
        }
        InkText {
            id: frd
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            width: Math.min(implicitWidth, parent.width * 0.3)
            elide: Text.ElideRight
            text: parent.detail
            ink: "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
    }
    component LinkRow: Item {
        id: lr
        property alias label: lrl.text
        property string url
        property bool indent: false
        objectName: "pageRow_" + label
        width: pages.width
        height: indent ? Math.max(24, editor.rowH - Theme.gap(8)) : editor.rowH
        RowLabel { id: lrl; x: lr.indent ? Theme.gap(12) : 0; width: editor.labelW - x; ink: "textDim" }
        InkText {
            id: lrt
            anchors.left: lrl.right; anchors.leftMargin: Theme.gap(lr.indent ? 14 : 6)
            anchors.verticalCenter: parent.verticalCenter
            width: Math.min(implicitWidth, lr.width - x)
            elide: Text.ElideMiddle
            text: lr.url
            ink: "accent"
            font { pixelSize: Theme.fs(lr.indent ? 11 : 12); family: Theme.fontFamily; underline: lrm.containsMouse }
            MouseArea { id: lrm; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                        onClicked: editor.openUrl(lr.url) }
        }
    }
    component ButtonRow: Item {
        id: br
        property alias label: brl.text
        property alias labelW: brl.width
        property string value
        property string detail
        property string action
        property string link
        signal act()
        width: pages.width
        height: editor.rowH
        MouseArea {
            objectName: "linkMenuArea"
            anchors.fill: parent
            enabled: br.link.length > 0
            acceptedButtons: Qt.RightButton
            onClicked: (m) => editor.linkMenu(br, m.x, m.y)
        }
        RowLabel { id: brl }
        InkText {
            anchors.left: brl.right; anchors.leftMargin: Theme.gap(6)
            anchors.right: brd.left; anchors.rightMargin: Theme.gap(6)
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideMiddle
            text: br.value
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.contentCaps }
        }
        InkText {
            id: brd
            anchors.right: brb.visible ? brb.left : parent.right; anchors.rightMargin: br.detail.length && brb.visible ? Theme.gap(8) : 0
            anchors.verticalCenter: parent.verticalCenter
            width: Math.min(implicitWidth, br.width * 0.3)
            elide: Text.ElideRight
            text: br.detail
            ink: "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        PushButton { id: brb; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                     visible: br.action.length > 0
                     width: editor.actionW; label: br.action; pad: 16; onClicked: br.act() }
    }
    component Heading: InkText {
        width: pages.width
        height: editor.rowH
        verticalAlignment: Text.AlignBottom
        bottomPadding: Theme.gap(6)
        ink: "textFaint"
        font { pixelSize: Theme.fs(10); weight: Theme.weightBold; family: Theme.fontFamily; letterSpacing: 0.5 }
    }
    component AddRow: Item {
        id: ar
        property alias label: arl.text
        property string scope
        readonly property string themeScope: scope
        property alias text: art.text
        property bool busy: false
        signal edited(string v)
        signal add()
        signal file()
        width: pages.width
        height: editor.rowH
        RowLabel { id: arl }
        InputField {
            textInput: art
            anchors.left: arl.right; anchors.leftMargin: Theme.gap(6)
            anchors.right: arAdd.left; anchors.rightMargin: Theme.gap(6)
            height: Theme.btnH
            anchors.verticalCenter: parent.verticalCenter
            radius: Theme.radii.medium
            TextInput {
                id: art
                objectName: ar.objectName + "Box"
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                activeFocusOnTab: true
                selectByMouse: true
                readOnly: ar.busy
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                onTextEdited: ar.edited(text)
                Keys.onReturnPressed: ar.add()
                Keys.onEnterPressed: ar.add()
            }
        }
        PushButton { id: arAdd; objectName: ar.objectName + "Add"; anchors.right: arFile.left; anchors.rightMargin: Theme.gap(6)
                     anchors.verticalCenter: parent.verticalCenter
                     width: editor.addW; label: ar.busy ? "Checking…" : "Add"; pad: 16
                     enabled: !ar.busy && art.text.trim().length > 0; onClicked: ar.add() }
        PushButton { id: arFile; objectName: ar.objectName + "File"; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                     width: editor.actionW; label: "File…"; pad: 16; enabled: !ar.busy; onClicked: ar.file() }
    }
    component InputRow: Item {
        id: ir
        property alias label: irl.text
        property string scope
        readonly property string themeScope: scope
        property alias text: irt.text
        property alias readOnly: irt.readOnly
        signal edited(string v)
        width: pages.width
        height: editor.rowH
        RowLabel { id: irl }
        InputField {
            textInput: irt
            anchors.left: irl.right; anchors.leftMargin: Theme.gap(6)
            anchors.right: parent.right
            height: Theme.btnH
            anchors.verticalCenter: parent.verticalCenter
            radius: Theme.radii.medium
            TextInput {
                id: irt
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                activeFocusOnTab: true
                selectByMouse: true
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                onTextEdited: ir.edited(text)
            }
        }
    }
}

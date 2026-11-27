import QtQuick
import QtQuick.Window
import ".."
import "report.js" as Report
import "errortext.js" as ErrorText

// Edit Metadata window: artist/title/album/year/
// genre fields, heuristic suggestion, API lookup chain, art source picker
// with custom art file, Save / Clear / Cancel.
MeloWindow {
    // NOT "layer" — Item has a built-in layer property that shadows the id
    // inside any Repeater delegate, silently. See tst_themekeys.
    id: editor
    width: 400
    height: Math.min(col.implicitHeight + Theme.inset("dialog", "top")
                     + Theme.inset("dialog", "bottom") + chromeHeight, 700)
    minimumWidth: 340
    minimumHeight: 260
    themeScope: "tags"
    heading: "Edit metadata"
    title: "melo metadata"
    flags: Qt.Dialog | Qt.FramelessWindowHint   // a child window: above its parent, no taskbar entry

    // its own surface, so it takes the same glass the other windows do
    // instead of riding on whatever the main window happened to be doing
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
    property var suggestion: null
    property bool lookupLoading: false
    property string lookupError

    property string fArtist
    property string fTitle
    property string fAlbum
    property string fYear
    property string fGenre
    property string artSource: "default"
    property string customArtFile
    property string albumArt
    property string albumArtFile
    // an imported file may name the video its plays count as; a YouTube
    // track's link is its own id and is shown, not edited
    readonly property bool isLocal: trackId.startsWith("local-")
    // what the errors sit on, for their glyph's contrast
    readonly property color face: Theme.roleColour(Theme.hasPage ? "page" : "window")
    // Open Settings on a file error: the download folder lives there
    signal settingsWanted()
    property string fLink
    property string linkWas
    property string linkError
    property string fileName
    property string fileError
    function watchUrl(id) { return id ? "https://www.youtube.com/watch?v=" + id : "" }

    function openFor(id) {
        trackId = id
        lookupError = ""; lookupLoading = false
        track = null; suggestion = null
        sidecar.rpc("metadata/get", { videoId: id }, (r) => {
            if (!r.ok || !r.result) return
            const t = r.result
            editor.track = t
            const m = t.metadata || {}
            fArtist = m.artist || ""
            fTitle = m.cleanTitle || ""
            fAlbum = m.album || ""
            fYear = m.year ? String(m.year) : ""
            fGenre = m.genre || ""
            artSource = m.artSource || "default"
            customArtFile = m.customArtFile || ""
            albumArt = m.albumArt || ""
            albumArtFile = m.albumArtFile || ""
            fLink = watchUrl(editor.isLocal ? (t.youtubeId || "") : t.id)
            linkWas = fLink; linkError = ""
            fileName = t.downloaded && t.fileName ? t.fileName : ""; fileError = ""
            editor.visible = true
            sidecar.rpc("metadata/suggest", { title: t.title, channel: t.channel }, (r2) => {
                if (r2.ok && r2.result) editor.suggestion = r2.result
            })
        })
    }

    function localArt(sub, f) {
        return WindowCtl.fileUrl(Settings.downloadPath + "/" + sub + "/" + f)
    }
    function artUrl() {
        if (!track) return ""
        if (artSource === "custom" && customArtFile) return localArt("albumart", customArtFile)
        if (artSource === "album") {
            if (albumArtFile) return localArt("albumart", albumArtFile)
            if (albumArt) return albumArt
        }
        if (artSource === "thumbnail")
            return track.thumbnailFile ? localArt("thumbs", track.thumbnailFile) : (track.thumbnail || "")
        if (customArtFile) return localArt("albumart", customArtFile)
        if (albumArtFile) return localArt("albumart", albumArtFile)
        if (albumArt) return albumArt
        return track.thumbnailFile ? localArt("thumbs", track.thumbnailFile) : (track.thumbnail || "")
    }

    function applySuggestion(m) {
        if (!m) return
        if (m.artist) fArtist = m.artist
        if (m.cleanTitle) fTitle = m.cleanTitle
        if (m.album) fAlbum = m.album
        if (m.year) fYear = String(m.year)
        if (m.genre) fGenre = m.genre
    }

    function doLookup() {
        const a = fArtist || (suggestion && suggestion.artist) || (track && track.channel) || ""
        const t = fTitle || (suggestion && suggestion.cleanTitle) || (track && track.title) || ""
        if (!a && !t) return
        lookupLoading = true
        lookupError = ""
        const cleanChannel = track && track.channel
            ? track.channel.replace(/\s*-\s*Topic$/, "") : ""
        const params = { artist: a, title: t }
        if (cleanChannel && a !== cleanChannel) params.rawArtist = cleanChannel
        sidecar.rpc("metadata/lookup", params, (r) => {
            lookupLoading = false
            if (r.ok && r.result && r.result.ok) {
                const res = r.result.result
                applySuggestion(res)
                if (res.albumArt) {
                    editor.albumArt = res.albumArt
                    sidecar.rpc("metadata/cacheAlbumArt",
                        { videoId: editor.trackId, artUrl: res.albumArt }, (c) => {
                        if (c.ok && c.result && c.result.path) editor.albumArtFile = c.result.path
                    })
                }
            } else {
                lookupError = (r.result && r.result.error) || r.error || "No results found"
            }
        })
    }

    function save() {
        const md = { source: "manual" }
        if (fArtist.trim()) md.artist = fArtist.trim()
        if (fTitle.trim()) md.cleanTitle = fTitle.trim()
        if (fAlbum.trim()) md.album = fAlbum.trim()
        const y = parseInt(fYear)
        if (!isNaN(y)) md.year = y
        if (fGenre.trim()) md.genre = fGenre.trim()
        if (artSource !== "default") md.artSource = artSource
        if (customArtFile) md.customArtFile = customArtFile
        if (albumArt) md.albumArt = albumArt
        if (albumArtFile) md.albumArtFile = albumArtFile
        const finish = () => {
            sidecar.rpc("metadata/save", { videoId: trackId, metadata: md }, () => {})
            visible = false
        }
        if (!isLocal || fLink.trim() === linkWas.trim()) { finish(); return }
        // the link first: a bad one keeps the editor open to say so
        sidecar.rpc("library/setYoutubeLink", { videoId: trackId, link: fLink }, (r) => {
            const res = r.ok ? r.result : null
            if (!res || !res.ok) { linkError = (res && res.error) || r.error || "could not link"; return }
            finish()
        })
    }
    function clearMeta() {
        sidecar.rpc("metadata/save", { videoId: trackId, metadata: null }, () => {})
        visible = false
    }

    // native portal file chooser (QtQuick.Dialogs dropped from the build)
    QtObject {
        id: audioDialog
        function open() {
            Portal.openFile("metadata-audio", "Choose the audio file", "Audio",
                            ["*.mp3", "*.opus", "*.ogg", "*.webm", "*.m4a", "*.flac", "*.wav"], false)
        }
    }
    QtObject {
        id: videoDialog
        function open() {
            Portal.openFile("metadata-video", "Choose a video", "Video",
                            ["*.mp4", "*.m4v", "*.mkv", "*.webm", "*.mov", "*.avi", "*.ogv",
                             "*.mpg", "*.mpeg", "*.ts", "*.wmv", "*.flv"], false)
        }
    }
    QtObject {
        id: artDialog
        function open() {
            Portal.openFile("metadata-art", "Choose cover art", "Images",
                            ["*.png", "*.jpg", "*.jpeg", "*.webp", "*.avif"], false)
        }
    }
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "metadata-audio" && paths.length) {
                editor.fileError = ""
                sidecar.rpc("library/replaceFile", { videoId: editor.trackId, path: paths[0] }, (r) => {
                    const res = r.ok ? r.result : null
                    if (!res || !res.ok) { editor.fileError = (res && res.error) || r.error || "could not use that file"; return }
                    sidecar.rpc("metadata/get", { videoId: editor.trackId }, (g) => {
                        if (g.ok && g.result) editor.fileName = g.result.fileName || ""
                    })
                })
                return
            }
            if (tag === "metadata-video" && paths.length) { Library.setLocalVideo(editor.trackId, paths[0]); return }
            if (tag !== "metadata-art") return
            sidecar.rpc("metadata/importArtFile", { videoId: editor.trackId, path: paths[0] }, (r) => {
                if (r.ok && r.result && r.result.ok) {
                    editor.customArtFile = r.result.artFile
                    editor.artSource = "custom"
                }
            })
        }
    }

    Item {
        parent: editor.body
        anchors.fill: parent

        Column {
            id: col
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.leftMargin: Theme.inset("dialog", "left")
            anchors.topMargin: Theme.inset("dialog", "top")
            anchors.rightMargin: Theme.inset("dialog", "right")
            spacing: editor.grid ? 0 : Theme.gap(10)

            // original info + art
            Row {
                readonly property string themeScope: "tags.original"
                readonly property string themeLabel: "Original info"
                width: parent.width
                spacing: Theme.gap(10)
                Surface {
                    width: Theme.ctl(56); height: Theme.ctl(56); radius: Theme.radii.medium
                    role: "button"
                    clip: true
                    Image {
                        anchors.fill: parent
                        source: editor.artUrl()
                        fillMode: Image.PreserveAspectCrop
                        asynchronous: true
                        visible: status === Image.Ready
                    }
                    Rectangle {
                        anchors.fill: parent
                        color: Qt.rgba(0, 0, 0, 0.5)
                        visible: artMa.containsMouse
                        InkText { anchors.centerIn: parent; text: "Edit"; ink: "textOnAccent"
                               font { pixelSize: Theme.fs(10); family: Theme.fontFamily } }
                    }
                    MouseArea { id: artMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: artDialog.open() }
                }
                Column {
                    width: parent.width - 66
                    spacing: Theme.gap(2)
                    anchors.verticalCenter: parent.verticalCenter
                    MFact { word: "Channel"; value: editor.track ? editor.track.channel : "" }
                    MFact { word: "Title"; value: editor.track ? editor.track.title : "" }
                }
            }

            Item { visible: editor.grid; width: 1; height: Theme.gap(10); MRule { } }
            // heuristic suggestion
            Surface {
                readonly property string themeScope: "tags.suggestion"
                readonly property string themeLabel: "Suggestion"
                visible: editor.suggestion !== null
                width: parent.width
                height: sugRow.implicitHeight + 12
                radius: Theme.radii.medium
                role: "panel"
                Row {
                    id: sugRow
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.left: parent.left; anchors.right: parent.right
                    anchors.margins: Theme.gap(8)
                    spacing: Theme.gap(8)
                    InkText {
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width - (editor.applyButton ? applyW.width + Theme.gap(8) : 50)
                        text: "Suggested: "
                              + (editor.suggestion ? (editor.suggestion.artist || "?") : "")
                              + " — "
                              + (editor.suggestion ? (editor.suggestion.cleanTitle || "?") : "")
                        ink: "textDim"
                        elide: Text.ElideRight
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    InkText {
                        visible: !editor.applyButton
                        text: "Apply"
                        ink: sugMa.containsMouse ? "highlight" : "text"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        MouseArea { id: sugMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: editor.applySuggestion(editor.suggestion) }
                    }
                    // a theme of link words or ruled cells: the theme's own button
                    PushButton {
                        id: applyW
                        visible: editor.applyButton
                        anchors.verticalCenter: parent.verticalCenter
                        label: "Apply"
                        onClicked: editor.applySuggestion(editor.suggestion)
                    }
                }
            }

            Item { visible: editor.grid && editor.suggestion !== null; width: 1; height: Theme.gap(10); MRule { } }
            // fields
            component MField: Item {
                property alias label: lbl.text
                property string themeScope
                property alias value: input.text
                property alias readOnly: input.readOnly
                signal edited(string v)
                width: col.width
                height: editor.rowH
                MRule { }
                InkText {
                    id: lbl
                    width: editor.labelColumn ? editor.labelW : Math.max(Theme.sp(50), implicitWidth)
                    anchors.verticalCenter: parent.verticalCenter
                    ink: editor.labelInk
                    // a setting row's label: the theme's settingsLabel step where it sets one
                    step: Theme.stepSet("settingsLabel") ? "settingsLabel@11" : ""
                    font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
                           weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal }
                }
                InputField {
                    textInput: input
                    anchors.left: lbl.right; anchors.leftMargin: Theme.gap(6)
                    anchors.right: parent.right
                    height: 24
                    anchors.verticalCenter: parent.verticalCenter
                    radius: Theme.radii.medium
                    TextInput {
                        id: input
                        anchors.fill: parent
                        anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                        verticalAlignment: TextInput.AlignVCenter
                        color: Theme.text
                        clip: true
                        activeFocusOnTab: true   // Tab walks the fields in order
                        selectByMouse: true
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        onTextEdited: parent.parent.edited(text)
                    }
                    // the text cursor over the whole box, padding included
                    MouseArea {
                        anchors.fill: parent
                        acceptedButtons: Qt.NoButton
                        cursorShape: Qt.IBeamCursor
                    }
                }
            }
            MField { label: "Artist"; themeScope: "tags.artist"; value: editor.fArtist; onEdited: (v) => editor.fArtist = v }
            MField { label: "Title"; themeScope: "tags.title";  value: editor.fTitle;  onEdited: (v) => editor.fTitle = v }
            MField { label: "Album"; themeScope: "tags.album";  value: editor.fAlbum;  onEdited: (v) => editor.fAlbum = v }
            MField { label: "Year"; themeScope: "tags.year";   value: editor.fYear;   onEdited: (v) => editor.fYear = v }
            MField { label: "Genre"; themeScope: "tags.genre";  value: editor.fGenre;  onEdited: (v) => editor.fGenre = v }
            MField { label: "YouTube"; themeScope: "tags.youtube"; value: editor.fLink; readOnly: !editor.isLocal
                     onEdited: (v) => { editor.fLink = v; editor.linkError = "" } }
            InlineError {
                readonly property string themeScope: "tags.linkError"
                readonly property string themeLabel: "Link error"
                readonly property var t: editor.linkError.length ? ErrorText.metadataLink(editor.linkError) : null
                objectName: "linkError"
                width: Math.min(implicitWidth, col.width); height: implicitHeight
                face: editor.face
                message: t ? t.text : ""
                actions: t && t.report ? [{ id: "report", label: "Report…" }] : []
                onTriggered: Report.send(Settings, "metadata", "link", { message: t.text, error: editor.linkError })
            }
            // the audio this entry plays; replacing it keeps the entry, so a
            // YouTube track still counts as its video
            Item {
                readonly property string themeScope: "tags.file"
                readonly property string themeLabel: "File"
                width: col.width
                height: editor.rowH
                MRule { }
                InkText {
                    id: fileLbl
                    width: editor.labelColumn ? editor.labelW : Math.max(Theme.sp(50), implicitWidth)
                    anchors.verticalCenter: parent.verticalCenter
                    text: "File"
                    ink: editor.labelInk
                    // a setting row's label: the theme's settingsLabel step where it sets one
                    step: Theme.stepSet("settingsLabel") ? "settingsLabel@11" : ""
                    font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
                           weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal }
                }
                InkText {
                    font.capitalization: editor.fileName.length ? Theme.contentCaps : Theme.labelCaps
                    anchors.left: fileLbl.right; anchors.leftMargin: Theme.gap(6)
                    anchors.right: replaceBtn.left; anchors.rightMargin: Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    elide: Text.ElideMiddle
                    text: editor.fileName.length ? editor.fileName : "Not downloaded"
                    ink: editor.fileName.length ? "text" : "textDim"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                EBtn { id: replaceBtn; anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                       label: "Replace…"; onClicked: audioDialog.open() }
            }
            InlineError {
                readonly property string themeScope: "tags.fileError"
                readonly property string themeLabel: "File error"
                readonly property var t: editor.fileError.length ? ErrorText.metadataFile(editor.fileError) : null
                objectName: "fileError"
                width: Math.min(implicitWidth, col.width); height: implicitHeight
                face: editor.face
                message: t ? t.text : ""
                actions: !t ? [] : (t.fix === "settings" ? [{ id: "settings", label: "Open Settings" }] : [])
                                   .concat(t.report ? [{ id: "report", label: "Report…" }] : [])
                onTriggered: (id) => {
                    if (id === "settings") editor.settingsWanted()
                    else Report.send(Settings, "metadata", "file", { message: t.text, error: editor.fileError })
                }
            }

            // the picture Now Playing shows: a linked file, the downloaded video, or YouTube's
            Item {
                readonly property string themeScope: "tags.video"
                id: videoRow
                readonly property string themeLabel: "Video"
                readonly property var info: (Library.videoGen, Library.videoInfo(editor.trackId))
                width: col.width
                height: editor.rowH
                MRule { }
                InkText {
                    id: videoLbl
                    width: editor.labelColumn ? editor.labelW : Math.max(Theme.sp(50), implicitWidth)
                    anchors.verticalCenter: parent.verticalCenter
                    text: "Video"
                    ink: editor.labelInk
                    // a setting row's label: the theme's settingsLabel step where it sets one
                    step: Theme.stepSet("settingsLabel") ? "settingsLabel@11" : ""
                    font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
                           weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal }
                }
                InkText {
                    font.capitalization: i.linked ? Theme.contentCaps : Theme.labelCaps
                    objectName: "videoValue"
                    anchors.left: videoLbl.right; anchors.leftMargin: Theme.gap(6)
                    anchors.right: videoBtns.left; anchors.rightMargin: Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    elide: Text.ElideMiddle
                    readonly property var i: videoRow.info || {}
                    text: i.linked ? i.linkedName + (i.linkedAway ? "  \u00b7  not found" : "")
                        : i.downloaded ? "Downloaded"
                        : i.downloading ? "Downloading\u2026"
                        : editor.isLocal && !(editor.track && editor.track.youtubeId) ? "None" : "YouTube"
                    ink: i.linked && !i.linkedAway ? "text" : "textDim"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                Row {
                    id: videoBtns
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(6)
                    EBtn { visible: !!(videoRow.info && videoRow.info.linked); label: "Remove"
                           onClicked: Library.clearLocalVideo(editor.trackId) }
                    EBtn { label: "Choose\u2026"; onClicked: videoDialog.open() }
                }
            }
            VideoDelayRow {
                objectName: "videoDelayRow"
                readonly property string themeScope: "tags.videoDelay"
                visible: !!(info && info.linked)
                width: col.width
                trackId: editor.trackId
                face: editor.face
            }

            // art source
            Item {
                readonly property string themeScope: "tags.art"
                readonly property string themeLabel: "Art"
                width: parent.width
                height: editor.rowH
                MRule { }
                InkText {
                    width: editor.labelColumn ? editor.labelW : Math.max(Theme.sp(50), implicitWidth)
                    anchors.verticalCenter: parent.verticalCenter
                    text: "Art"
                    ink: editor.labelInk
                    // a setting row's label: the theme's settingsLabel step where it sets one
                    step: Theme.stepSet("settingsLabel") ? "settingsLabel@11" : ""
                    font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
                           weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal }
                }
                SelectHead {
                    id: artSel
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    readonly property var opts: [
                        { value: "default", label: "Auto" },
                        { value: "thumbnail", label: "Thumbnail" },
                        { value: "album", label: "Album art" },
                        { value: "custom", label: "Custom file" },
                    ]
                    function labelFor(v) {
                        for (const o of opts) if (o.value === v) return o.label
                        return v
                    }
                    label: labelFor(editor.artSource)
                    menu: mdMenu
                    onClicked: {
                        const p = artSel.mapToItem(null, 0, artSel.height)
                        mdMenu.openAt(editor, p.x, p.y, artSel.opts.map(o =>
                            ({ label: o.label, act: () => editor.artSource = o.value })), artSel)
                    }
                }
            }

            // footer: lookup + actions
            Item {
                width: parent.width
                height: Theme.btnH + (editor.grid ? Theme.gap(10) : 0)
                component EBtn: PushButton { pad: 20 }
                Row {
                    spacing: Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    EBtn { label: editor.lookupLoading ? "Looking up…" : "Lookup"
                        readonly property string themeScope: "tags.lookup"
                        readonly property string themeLabel: "Lookup"
                           // a lookup already out: nothing to press until it lands
                           enabled: !editor.lookupLoading
                           onClicked: editor.doLookup() }
                    InlineError {
                        readonly property string themeScope: "tags.lookupError"
                        readonly property string themeLabel: "Lookup error"
                        objectName: "lookupError"
                        anchors.verticalCenter: parent.verticalCenter
                        width: implicitWidth; height: implicitHeight
                        face: editor.face
                        message: editor.lookupError.length ? ErrorText.lookup(editor.lookupError) : ""
                    }
                }
                Row {
                    spacing: Theme.gap(8)
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    EBtn { label: "Clear"; onClicked: editor.clearMeta()
                           readonly property string themeScope: "tags.clear" }
                    EBtn { label: "Cancel"; onClicked: editor.visible = false
                           readonly property string themeScope: "tags.cancel" }
                    EBtn { label: "Save"; accent: true; onClicked: editor.save()
                           readonly property string themeScope: "tags.save" }
                }
            }
        }
    }

    DropMenu { id: mdMenu }

    // headerGrid: the fields are rows of the window's grid, ruled frame to frame, as Settings' are
    readonly property bool grid: Theme.headerGrid
    readonly property bool applyButton: grid || Theme.linkButtons
    readonly property real rowH: grid ? 26 + Theme.gap(10) : 26
    readonly property string labelInk: grid ? "text" : "textDim"
    // under the settingsLabel step or capitals the labels share one column, as wide as the widest of them
    readonly property bool labelColumn: Theme.stepSet("settingsLabel") || Theme.labelCaps !== Font.MixedCase
    readonly property real labelW: Math.max(Theme.sp(50), widestLabel.implicitWidth)
    // a measure, never drawn: a plain Text, the step's case and tracking set by hand
    Text {
        id: widestLabel
        parent: editor.contentItem
        visible: false
        text: "YouTube"
        font { pixelSize: Theme.stepSet("settingsLabel") ? Theme.fs(11, "settingsLabel") : Theme.fs(11); family: Theme.fontFamily
               weight: Theme.stepSet("settingsLabel") ? Theme.fw(Font.Normal, "settingsLabel@11") : Font.Normal
               capitalization: Theme.stepSet("settingsLabel") ? Theme.step("settingsLabel@11").caps : Font.MixedCase
               letterSpacing: Theme.stepSet("settingsLabel") ? Theme.stepTracking("settingsLabel@11", Theme.fs(11, "settingsLabel")) : 0 }
    }
    // "Channel: Name": the word a label, the name content
    component MFact: Item {
        id: fact
        property string word
        property string value
        width: parent.width
        height: factValue.implicitHeight
        InkText { id: factWord; text: fact.word + ": "; ink: "textFaint"
                  font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
        InkText { id: factValue; x: factWord.implicitWidth; width: Math.max(0, fact.width - x); elide: Text.ElideRight
                  text: fact.value; ink: "textFaint"
                  font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.contentCaps } }
    }
    component MRule: Rectangle {
        visible: editor.grid
        anchors.bottom: parent.bottom
        x: -col.x; width: editor.width; height: Theme.gridRule
        color: Theme.roleColour(Theme.scoped("border", this))
    }
}

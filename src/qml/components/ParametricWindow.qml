import QtQuick
import QtQuick.Window
import ".."

MeloWindow {
    id: win
    heading: preset ? preset.name : ""
    themeScope: "peq"
    title: "melo parametric EQ"
    flags: Qt.Dialog | Qt.FramelessWindowHint
    width: 440
    height: Math.min(content.implicitHeight + Theme.inset("dialog", "top") + Theme.inset("dialog", "bottom") + chromeHeight,
                     Math.max(320, Screen.desktopAvailableHeight * 0.8))
    minimumWidth: 400
    minimumHeight: 200

    property var preset: null

    readonly property int maxBands: 20
    readonly property var types: [{ value: "peak", label: "Peak" }, { value: "lowshelf", label: "Low shelf" },
                                  { value: "highshelf", label: "High shelf" }]
    readonly property var ranges: ({ freq: [10, 24000], gainDb: [-24, 20], q: [0.1, 20], preampDb: [-60, 12] })
    readonly property int bandCount: preset ? preset.bands.length : 0

    function openFor(name) {
        const list = Settings.uiGet("peqPresets", [])
        const p = Array.isArray(list) ? list.find((x) => x && x.name === name) : null
        if (!p) return
        preset = JSON.parse(JSON.stringify(p))
        openWindow()
        raise()
    }
    function copy() { return JSON.parse(JSON.stringify(preset)) }
    function apply(p) {
        preset = p
        const list = Settings.uiGet("peqPresets", [])
        Settings.uiSet("peqPresets", (Array.isArray(list) ? list : []).map((x) => x && x.name === p.name ? p : x))
    }
    function valueOf(key, text) {
        const v = parseFloat(String(text).trim().replace(",", "."))
        if (!isFinite(v)) return NaN
        return Math.min(ranges[key][1], Math.max(ranges[key][0], Math.round(v * 100) / 100))
    }
    function setBand(i, key, v) {
        if (preset.bands[i][key] === v) return
        const p = copy()
        p.bands[i][key] = v
        apply(p)
    }
    function setPreamp(v) {
        if (preset.preampDb === v) return
        const p = copy()
        p.preampDb = v
        apply(p)
    }
    function addBand() {
        if (bandCount >= maxBands) return
        const p = copy()
        p.bands.push({ type: "peak", freq: 1000, gainDb: 0, q: 0.71 })
        apply(p)
    }
    function removeBand(i, keys) {
        const p = copy()
        p.bands.splice(i, 1)
        apply(p)
        if (keys) Qt.callLater(() => {
            const row = bandRows.itemAt(Math.min(i, bandCount - 1))
            if (row) (row as Row).children[row.children.length - 1].forceActiveFocus()
            else addKey.forceActiveFocus()
        })
    }
    function typeLabel(t) { const o = types.find((x) => x.value === t); return o ? o.label : t }
    function fmt(v) { return String(Math.round(v * 100) / 100) }

    onVisibleChanged: if (!visible) typeMenu.close()

    Item {
        parent: win.body
        anchors.fill: parent

        Column {
            id: content
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.topMargin: Theme.inset("dialog", "top")
            anchors.leftMargin: Theme.inset("dialog", "left")
            anchors.rightMargin: Theme.inset("dialog", "right")
            spacing: Theme.gap(6)

            Row {
                spacing: Theme.gap(6)
                ColumnLabel { width: win.typeW; text: "Type" }
                ColumnLabel { width: win.fieldW; text: "Freq" }
                ColumnLabel { width: win.fieldW; text: "Gain" }
                ColumnLabel { width: win.fieldW; text: "Q" }
            }
            Flickable {
                id: bandFlick
                width: parent.width
                height: Math.min(bandCol.implicitHeight, win.maxBandsH)
                contentHeight: bandCol.implicitHeight
                clip: contentHeight > height
                boundsBehavior: Flickable.StopAtBounds
                Column {
                    id: bandCol
                    width: parent.width
                    spacing: Theme.gap(6)
                    Repeater {
                        id: bandRows
                        model: win.bandCount
                        Row {
                            id: bandRow
                            required property int index
                            readonly property var band: win.preset && index < win.bandCount ? win.preset.bands[index] : null
                            spacing: Theme.gap(6)
                            SelectHead {
                                id: typeSel
                                objectName: "type" + bandRow.index
                                width: win.typeW
                                activeFocusOnTab: true
                                label: bandRow.band ? win.typeLabel(bandRow.band.type) : ""
                                menu: typeMenu
                                function pick(t) { win.setBand(bandRow.index, "type", t) }
                                function step(d) {
                                    const i = win.types.findIndex((x) => x.value === bandRow.band.type)
                                    pick(win.types[(i + d + win.types.length) % win.types.length].value)
                                }
                                onActiveFocusChanged: if (activeFocus) bandFlick.contentY = Math.max(0, Math.min(bandRow.y, bandFlick.contentHeight - bandFlick.height))
                                onClicked: {
                                    const p = typeSel.mapToItem(null, 0, typeSel.height + 2)
                                    typeMenu.openAt(win, p.x, p.y, win.types.map((o) => ({ label: o.label, check: Theme.listMenus && o.value === bandRow.band.type,
                                                                                            act: () => typeSel.pick(o.value) })), typeSel)
                                }
                                Keys.onUpPressed: step(-1)
                                Keys.onDownPressed: step(1)
                                Keys.onSpacePressed: clicked()
                                Keys.onReturnPressed: clicked()
                            }
                            NumField { key: "freq"; index: bandRow.index; value: bandRow.band ? bandRow.band.freq : 0 }
                            NumField { key: "gainDb"; name: "gain"; index: bandRow.index; value: bandRow.band ? bandRow.band.gainDb : 0 }
                            NumField { key: "q"; index: bandRow.index; value: bandRow.band ? bandRow.band.q : 0 }
                            GlyphKey {
                                id: removeKey
                                objectName: "remove" + bandRow.index
                                glyph: "close"
                                tip: "Remove"
                                activeFocusOnTab: true
                                onGo: win.removeBand(bandRow.index, removeKey.activeFocus)
                                Keys.onSpacePressed: clicked()
                                Keys.onReturnPressed: clicked()
                            }
                        }
                    }
                }
            }
            Item {
                width: parent.width
                height: Theme.btnH
                PushButton {
                    id: addKey
                    objectName: "addBand"
                    label: "Add band"
                    enabled: win.bandCount < win.maxBands
                    activeFocusOnTab: true
                    onClicked: win.addBand()
                    Keys.onSpacePressed: clicked()
                    Keys.onReturnPressed: clicked()
                }
                Row {
                    anchors.right: parent.right
                    spacing: Theme.gap(6)
                    ColumnLabel { anchors.verticalCenter: parent.verticalCenter; text: "Preamp" }
                    NumField { key: "preampDb"; name: "preamp"; index: -1; value: win.preset ? win.preset.preampDb : 0 }
                }
            }
        }
    }

    DropMenu { id: typeMenu }

    readonly property real fieldW: Theme.sp(64)
    readonly property real typeW: Theme.sp(96)
    readonly property real maxBandsH: Math.max(160, Screen.desktopAvailableHeight * 0.8 - 160)

    component ColumnLabel: InkText {
        ink: "textDim"
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
    }
    component NumField: InputField {
        id: nf
        property string key
        property string name: key
        property int index
        property real value
        textInput: input
        width: win.fieldW
        height: Theme.btnH
        radius: Theme.radii.medium
        TextInput {
            id: input
            objectName: nf.index < 0 ? nf.name : nf.name + nf.index
            anchors.fill: parent
            anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
            verticalAlignment: TextInput.AlignVCenter
            color: Theme.text
            clip: true
            activeFocusOnTab: true
            selectByMouse: true
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            text: win.fmt(nf.value)
            onActiveFocusChanged: if (activeFocus) selectAll()
            onEditingFinished: {
                const v = win.valueOf(nf.key, text)
                if (!isNaN(v)) {
                    if (nf.index < 0) win.setPreamp(v)
                    else win.setBand(nf.index, nf.key, v)
                }
                text = Qt.binding(() => win.fmt(nf.value))
            }
        }
        MouseArea {
            anchors.fill: parent
            acceptedButtons: Qt.NoButton
            cursorShape: Qt.IBeamCursor
        }
    }
}

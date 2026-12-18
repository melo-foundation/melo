import QtQuick
import QtQuick.Window
import ".."
import "screenfit.js" as ScreenFit

MeloWindow {
    id: shelf
    property var picker: null
    heading: "Swatches"
    title: "melo swatches"
    flags: Qt.Popup | Qt.FramelessWindowHint
    minimumWidth: Theme.sp(340)
    minimumHeight: Theme.ctl(64)

    readonly property real pad: Theme.inset("tool", "top")
    readonly property real padB: Theme.inset("tool", "bottom")
    readonly property real gap: Theme.gap(6)

    property var swatches: []
    readonly property bool themeSection: shelf.visible || shelf.themeSwatches.length > 0
    property int themeSwatchRev: 0
    readonly property var themeSwatches: {
        const dep = Theme.p
        const rev = shelf.themeSwatchRev
        if (typeof ThemeBackend === "undefined") return []
        const v = ThemeBackend.themeSwatches()
        const out = []
        if (v && typeof v.length === "number")
            for (let i = 0; i < v.length; ++i) if (v[i] && v[i].id !== undefined) out.push(v[i])
        return out
    }
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onThemeSwatchesChanged() { shelf.themeSwatchRev++ }
    }
    function addToTheme(name) {
        if (!picker || typeof ThemeBackend === "undefined") return
        const n = String(name).trim()
        if (n.length === 0) return
        const id = newId()
        Theme.setThemeSwatch(id, n, picker.currentValue())
        picker.entryFrom = id
    }
    function updateTheme(id) {
        if (!picker || typeof ThemeBackend === "undefined") return
        Theme.setThemeSwatch(id, "", picker.currentValue())
        picker.entryFrom = String(id)
    }
    readonly property var desktopSwatches: Theme.desktopRoles.map(d => ({ name: d.name,
        entry: d.role === "accent" ? "systemaccent:" + Theme.desktop.highlight.toString().slice(0, 7) : "system:" + d.role }))
    function stamped(entry, id) { return Theme.stamped(entry, id) }
    function dropFromTheme(id) {
        if (typeof ThemeBackend === "undefined") return
        ThemeBackend.setThemeSwatches(withoutId(themeSwatches, id))
    }
    function withoutId(list, id) { return list.filter(s => s.id !== id) }
    function promote(sw) {
        const list = swatches.slice()
        list.push(({ id: newId(), name: sw.name, entry: sw.entry }))
        store(list)
    }
    function hasByName(name) {
        for (let i = 0; i < swatches.length; ++i) if (swatches[i].name === name) return true
        return false
    }
    function load() {
        const v = typeof Settings !== "undefined" ? Settings.uiGet("swatches", []) : []
        const out = []
        if (v && typeof v.length === "number")
            for (let i = 0; i < v.length; ++i)
                if (v[i] && v[i].id !== undefined) out.push(v[i])
        swatches = out
    }
    function store(list) {
        swatches = list
        if (typeof Settings !== "undefined") Settings.uiSet("swatches", list)
    }
    function newId() {
        return "s" + Date.now().toString(36) + Math.floor(Math.random() * 4096).toString(36)
    }
    function add(name) {
        if (!picker) return
        const n = String(name).trim()
        if (n.length === 0) return
        const list = swatches.slice()
        list.push(({ id: newId(), name: n, entry: picker.currentValue() }))
        store(list)
    }
    function drop(id) { store(withoutId(swatches, id)) }
    function update(id) {
        if (!picker) return
        store(swatches.map(s => s.id === id ? ({ id: s.id, name: s.name, entry: picker.currentValue() }) : s))
    }

    function openBeside(key) {
        if (visible) { close(); return }
        if (dismissed && Date.now() - dismissedAt < 1000) { dismissed = false; return }
        load()
        width = Math.max(minimumWidth, Math.round(Theme.sp(380)))
        fitHeight()
        const at = key && key.Window.window ? key : (picker ? picker.contentItem : null)
        if (at) {
            const win = at.Window.window
            transientParent = win
            const g = at.mapToGlobal(at.width, at.height), m = Theme.gap(6)
            const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, win,
                                    Math.round(g.x + m), Math.round(g.y - height), width, height)
            x = p.x
            y = p.y
        }
        applyGlass()
        visible = true
        requestActivate()
        shelfBody.forceActiveFocus()
    }
    function close() { visible = false }
    property bool dismissed: false
    property double dismissedAt: 0
    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    Connections {
        target: shelf.presses
        function onWindowPressed(window) {
            shelf.dismissed = window !== shelf && shelf.visible
            if (shelf.dismissed) { shelf.dismissedAt = Date.now(); shelf.close() }
        }
    }
    function picked(id, entry, stamp) {
        if (picker) picker.applySwatch(id, entry, stamp)
        close()
    }
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: shelf.settling = false }
    onVisibleChanged: if (visible) { settling = true; settleEnd.restart() }
    function fitHeight() {
        height = Math.max(minimumHeight, Math.round(chromeHeight + shelfBody.implicitHeight + pad + padB))
    }
    Connections {
        target: shelf.visible && shelf.settling ? shelfBody : null
        function onImplicitHeightChanged() { shelf.fitHeight() }
    }
    Connections {
        target: shelf.visible && shelf.picker ? shelf.picker : null
        function onVisibleChanged() { if (!shelf.picker.visible) shelf.visible = false }
    }

    Column {
        id: shelfBody
        objectName: "swatchShelfBody"
        parent: shelf.body
        Keys.onEscapePressed: shelf.close()
        anchors.left: parent.left; anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: Theme.inset("tool", "left"); anchors.rightMargin: Theme.inset("tool", "right")
        anchors.topMargin: shelf.pad; anchors.bottomMargin: shelf.padB
        spacing: shelf.gap

        InkText {
            width: parent.width
            text: "desktop"
            ink: "textFaint"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        Grid {
            objectName: "desktopSwatchGrid"
            width: parent.width
            columns: grid.columns
            columnSpacing: Theme.gap(6); rowSpacing: Theme.gap(6)
            Repeater {
                model: shelf.desktopSwatches
                Item {
                    id: dsw
                    required property var modelData
                    objectName: "desktopSwatch_" + modelData.name
                    width: (parent.width - (grid.columns - 1) * Theme.gap(6)) / grid.columns
                    height: Theme.ctl(40) + Theme.fs(13) + Theme.gap(3)
                    Item {
                        id: dswFace
                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                        height: Theme.ctl(40)
                        Checker { anchors.fill: parent }
                        EntryChip { anchors.fill: parent; entry: dsw.modelData.entry }
                        Rectangle {
                            anchors.fill: parent
                            color: "transparent"; radius: Theme.radii.small
                            border.color: dswMa.containsMouse ? Theme.accent : Theme.border
                        }
                        MouseArea {
                            id: dswMa
                            anchors.fill: parent; hoverEnabled: true
                            onClicked: shelf.picked("", dsw.modelData.entry, false)
                        }
                    }
                    InkText {
                        anchors.top: dswFace.bottom; anchors.topMargin: 1
                        width: parent.width
                        elide: Text.ElideRight
                        horizontalAlignment: Text.AlignHCenter
                        text: dsw.modelData.name
                        ink: "textDim"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                }
            }
        }
        InkText {
            width: parent.width
            visible: shelf.themeSection
            text: "theme"
            ink: "textFaint"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        Grid {
            objectName: "themeSwatchGrid"
            width: parent.width
            columns: grid.columns
            columnSpacing: Theme.gap(6); rowSpacing: Theme.gap(6)
            visible: shelf.themeSwatches.length > 0
            Repeater {
                model: shelf.themeSwatches
                Item {
                    id: tsw
                    required property var modelData
                    objectName: "themeSwatch_" + modelData.name
                    width: (parent.width - (grid.columns - 1) * Theme.gap(6)) / grid.columns
                    height: Theme.ctl(40) + Theme.fs(13) + Theme.gap(3)
                    Item {
                        id: tswFace
                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                        height: Theme.ctl(40)
                        Checker { anchors.fill: parent }
                        EntryChip { anchors.fill: parent; entry: tsw.modelData.entry }
                        Rectangle {
                            anchors.fill: parent
                            color: "transparent"; radius: Theme.radii.small
                            border.color: tswMa.containsMouse ? Theme.accent : Theme.border
                        }
                        MouseArea {
                            id: tswMa
                            anchors.fill: parent; hoverEnabled: true
                            onClicked: shelf.picked(tsw.modelData.id, tsw.modelData.entry, true)
                        }
                        Row {
                            anchors.right: parent.right; anchors.top: parent.top
                            anchors.margins: Theme.gap(2)
                            spacing: Theme.gap(2)
                            visible: tswMa.containsMouse || keepMa.containsMouse || tswRmMa.containsMouse || tswUpMa.containsMouse
                            component TTool: Rectangle {
                                id: tool
                                property string glyph
                                property bool pressed: false
                                property bool hovered: false
                                width: Theme.ctl(22); height: Theme.ctl(22)
                                radius: 2
                                color: Theme[Theme.faceOf("button", tool.hovered, tool.pressed)]
                                border.color: tool.hovered ? Theme.borderStrong : Theme.border
                                Icon { anchors.centerIn: parent; name: tool.glyph; size: Theme.glyph(12); ink: Theme.btnInk("text")
                                       anchors.horizontalCenterOffset: Theme.pressShift(tool.pressed)
                                       anchors.verticalCenterOffset: Theme.pressShift(tool.pressed) }
                            }
                            TTool {
                                objectName: "themeSwatchUpdate_" + tsw.modelData.name
                                pressed: tswUpMa.pressed; hovered: tswUpMa.containsMouse
                                glyph: "revert"
                                MouseArea { id: tswUpMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: shelf.updateTheme(tsw.modelData.id) }
                            }
                            TTool {
                                objectName: "themeSwatchKeep_" + tsw.modelData.name
                                pressed: keepMa.pressed; hovered: keepMa.containsMouse
                                glyph: "plus"
                                MouseArea { id: keepMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: shelf.promote(tsw.modelData) }
                            }
                            TTool {
                                objectName: "themeSwatchDrop_" + tsw.modelData.name
                                pressed: tswRmMa.pressed; hovered: tswRmMa.containsMouse
                                glyph: "close"
                                MouseArea { id: tswRmMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: shelf.dropFromTheme(tsw.modelData.id) }
                            }
                        }
                    }
                    InkText {
                        anchors.top: tswFace.bottom; anchors.topMargin: 1
                        width: parent.width
                        elide: Text.ElideRight
                        horizontalAlignment: Text.AlignHCenter
                        text: tsw.modelData.name
                        ink: shelf.hasByName(tsw.modelData.name) ? "textFaint" : "textDim"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                }
            }
        }
        Row {
            width: parent.width
            spacing: Theme.gap(6)
            visible: shelf.themeSection
            InputField {
                textInput: themeNameIn
                width: parent.width - themeAddBtn.width - Theme.gap(6)
                height: Theme.ctl(28)
                radius: Theme.radii.small
                TextInput {
                    id: themeNameIn
                    objectName: "themeSwatchName"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    clip: true
                    selectByMouse: true
                    Keys.onReturnPressed: { shelf.addToTheme(text); text = "" }
                }
            }
            PushButton {
                id: themeAddBtn
                objectName: "themeSwatchAdd"
                enabled: themeNameIn.text.length > 0
                width: Theme.ctl(56)
                radius: Theme.radii.small
                label: "add"; ink: "textDim"
                onClicked: { shelf.addToTheme(themeNameIn.text); themeNameIn.text = "" }
            }
        }
        InkText {
            width: parent.width
            visible: shelf.swatches.length > 0
            text: "yours"
            ink: "textFaint"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
        }
        Grid {
            id: grid
            objectName: "swatchGrid"
            width: parent.width
            columns: Math.max(2, Math.floor((width + Theme.gap(4)) / (Theme.ctl(96) + Theme.gap(6))))
            columnSpacing: Theme.gap(6); rowSpacing: Theme.gap(6)
            visible: shelf.swatches.length > 0
            Repeater {
                model: shelf.swatches
                Item {
                    id: sw
                    required property var modelData
                    objectName: "swatch_" + modelData.name
                    width: (grid.width - (grid.columns - 1) * Theme.gap(6)) / grid.columns
                    height: Theme.ctl(40) + Theme.fs(13) + Theme.gap(3)
                    Item {
                        id: swFace
                        anchors.left: parent.left; anchors.right: parent.right; anchors.top: parent.top
                        height: Theme.ctl(40)
                        Checker { anchors.fill: parent }
                        EntryChip { anchors.fill: parent; entry: sw.modelData.entry }
                        Rectangle {
                            anchors.fill: parent
                            color: "transparent"; radius: Theme.radii.small
                            border.color: swMa.containsMouse ? Theme.accent : Theme.border
                        }
                        MouseArea {
                            id: swMa
                            anchors.fill: parent; hoverEnabled: true
                            onClicked: shelf.picked(sw.modelData.id, sw.modelData.entry, false)
                        }
                        Row {
                            anchors.right: parent.right; anchors.top: parent.top
                            anchors.margins: Theme.gap(2)
                            spacing: Theme.gap(2)
                            visible: swMa.containsMouse || upMa.containsMouse || rmMa.containsMouse
                            component Tool: Rectangle {
                                id: tool
                                property string glyph
                                property bool pressed: false
                                property bool hovered: false
                                signal go()
                                width: Theme.ctl(22); height: Theme.ctl(22)
                                radius: 2
                                color: Theme[Theme.faceOf("button", tool.hovered, tool.pressed)]
                                border.color: tool.hovered ? Theme.borderStrong : Theme.border
                                Icon { anchors.centerIn: parent; name: tool.glyph; size: Theme.glyph(12); ink: Theme.btnInk("text")
                                       anchors.horizontalCenterOffset: Theme.pressShift(tool.pressed)
                                       anchors.verticalCenterOffset: Theme.pressShift(tool.pressed) }
                            }
                            Tool {
                                objectName: "swatchUpdate_" + sw.modelData.name
                                pressed: upMa.pressed; hovered: upMa.containsMouse
                                glyph: "revert"
                                MouseArea { id: upMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: shelf.update(sw.modelData.id) }
                            }
                            Tool {
                                objectName: "swatchDrop_" + sw.modelData.name
                                pressed: rmMa.pressed; hovered: rmMa.containsMouse
                                glyph: "close"
                                MouseArea { id: rmMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: shelf.drop(sw.modelData.id) }
                            }
                        }
                    }
                    InkText {
                        anchors.top: swFace.bottom; anchors.topMargin: 1
                        width: parent.width
                        elide: Text.ElideRight
                        horizontalAlignment: Text.AlignHCenter
                        text: sw.modelData.name
                        ink: "textDim"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                }
            }
        }

        Row {
            width: parent.width
            spacing: Theme.gap(6)
            InputField {
                textInput: nameIn
                width: parent.width - saveBtn.width - Theme.gap(6)
                height: Theme.ctl(28)
                radius: Theme.radii.small
                TextInput {
                    id: nameIn
                    objectName: "swatchName"
                    anchors.fill: parent
                    anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                    verticalAlignment: TextInput.AlignVCenter
                    color: Theme.text
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    clip: true
                    selectByMouse: true
                    Keys.onReturnPressed: { shelf.add(text); text = "" }
                }
            }
            PushButton {
                id: saveBtn
                objectName: "swatchSave"
                enabled: nameIn.text.length > 0
                width: Theme.ctl(56)
                radius: Theme.radii.small
                label: "save"; ink: "textDim"
                onClicked: { shelf.add(nameIn.text); nameIn.text = "" }
            }
        }
    }
}

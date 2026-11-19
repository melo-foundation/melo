import QtQuick
import ".."
import "../.."
import "elements.js" as E

// Edit appearance: the selected element's rows, docked at the window's
// right. Header: the theme, its edited state, undo, the theme's acts, Done.
Surface {
    id: insp
    objectName: "appearanceInspector"
    property var hostWindow: null
    property var dialog: null          // ChoiceDialog
    property var picker: null          // ColorPicker
    property var menu: null            // DropMenu
    property string slot: "barMain"    // the player slot the bar rows edit
    property string notice: ""         // a passing line under the header
    signal arrange(string slot)

    role: "panel"
    borderRole: "border"
    borderWidth: 0
    readonly property var element: E.byId(Theme.inspectElement) || E.byId("theme")
    readonly property var parentElement: insp.element.parent ? E.byId(insp.element.parent) : null

    function select(id) { Theme.inspectElement = E.byId(id) ? id : "theme" }
    function done() {
        if (Theme.arranging) Theme.arranging = false
        Theme.editingAppearance = false
    }
    function say(text) { insp.notice = text; noticeTimer.restart() }
    Timer { id: noticeTimer; interval: 3000; onTriggered: insp.notice = "" }

    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        insp.menu.openAt(insp.hostWindow, p.x, p.y, rows, from)
    }
    function themeMenu(from) {
        insp.openAt(from, ThemeBackend.themes.map(t => ({ label: t.name, check: t.id === ThemeBackend.activeId,
                                                          act: () => AppearanceDraft.pick(t.id, insp.dialog) })))
    }
    function moreMenu(from) {
        const rows = []
        if (ThemeBackend.dirty && !ThemeBackend.activeBuiltIn)
            rows.push({ label: "Save", act: () => AppearanceDraft.save() })
        rows.push({ label: "Save as…", act: () => AppearanceDraft.saveAs(insp.dialog, null) })
        if (ThemeBackend.dirty) rows.push({ label: "Discard", act: () => AppearanceDraft.discard(insp.dialog) })
        rows.push({ label: "Export", rule: true, act: () => Portal.saveFile("inspector-export", "Export theme",
                                                                      ThemeBackend.activeName + ThemeBackend.exportSuffix(), "Theme", ["*" + ThemeBackend.exportSuffix()]) })
        rows.push({ label: "Import", act: () => Portal.openFile("inspector-import", "Import theme", "Theme", ["*.json", "*.melotheme"], false) })
        insp.openAt(from, rows)
    }
    function elementMenu(from) {
        insp.openAt(from, E.ELEMENTS.map(e => ({ label: e.label, check: e.id === insp.element.id,
                                                 act: () => insp.select(e.id) })))
    }
    function slotMenu(from) {
        insp.openAt(from, E.SLOTS.map(s => ({ label: s.label, check: s.value === insp.slot,
                                              act: () => insp.slot = s.value })))
    }
    function exportTo(path) {
        if (!ThemeBackend.exportLive(path)) insp.say("Could not write " + path + ". Pick another folder.")
        else insp.say("Exported " + ThemeBackend.activeName)
    }
    function importFrom(path) {
        const id = ThemeBackend.importTheme(path)
        if (id && id.length) { insp.say("Imported " + AppearanceDraft.themeName(id)); AppearanceDraft.pick(id, insp.dialog) }
        else insp.say(ThemeBackend.lastError.length ? ThemeBackend.lastError : "Could not import " + path + ".")
    }
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "inspector-export" && paths.length) insp.exportTo(paths[0])
            else if (tag === "inspector-import" && paths.length) insp.importFrom(paths[0])
        }
    }

    // test hooks
    function rowCount() { return rolesRep.count + keysRep.count }

    TextMetrics { id: editedTm; text: "· Edited"; font.pixelSize: Theme.fs(11); font.family: Theme.fontFamily }

    Rectangle { anchors.left: parent.left; anchors.top: parent.top; anchors.bottom: parent.bottom
                width: 1; color: Theme.border }

    Column {
        id: head
        x: Theme.gap(8); y: Theme.gap(8)
        width: parent.width - Theme.gap(16)
        spacing: Theme.gap(6)
        Item {
            width: parent.width; height: Theme.sp(26)
            SelectHead {
                id: themeSel
                objectName: "inspectorTheme"
                anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
                width: Math.min(Theme.sp(150), parent.width - tools.width - Theme.gap(10)
                                               - (ThemeBackend.dirty ? editedTm.width + Theme.gap(8) : 0))
                height: Theme.sp(24)
                label: ThemeBackend.activeName
                menu: insp.menu
                onClicked: insp.themeMenu(themeSel)
            }
            InkText {
                id: editedText
                objectName: "inspectorEdited"
                anchors.left: themeSel.right; anchors.leftMargin: Theme.gap(4)
                anchors.right: tools.left; anchors.rightMargin: Theme.gap(4)
                anchors.verticalCenter: parent.verticalCenter
                visible: ThemeBackend.dirty
                text: "· Edited"
                ink: "textDim"
                elide: Text.ElideRight
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            Row {
                id: tools
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(3)
                PushButton { objectName: "inspectorUndo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "↶"; fontSize: 12
                             enabled: AppearanceDraft.canUndo; onClicked: AppearanceDraft.undo() }
                PushButton { objectName: "inspectorRedo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "↷"; fontSize: 12
                             enabled: AppearanceDraft.canRedo; onClicked: AppearanceDraft.redo() }
                PushButton { id: moreBtn; objectName: "inspectorMore"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "⋯"; fontSize: 12
                             onClicked: insp.moreMenu(moreBtn) }
                PushButton { objectName: "inspectorDone"; height: Theme.sp(24); label: "Done"; onClicked: insp.done() }
            }
        }
        InkText {
            visible: insp.notice.length > 0
            width: parent.width
            text: insp.notice
            ink: insp.notice.indexOf("Could not") === 0 || insp.notice.indexOf("theme version") === 0 ? "danger" : "textDim"
            wrapMode: Text.Wrap
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        Rectangle { width: parent.width; height: 1; color: Theme.border }
        ARow {
            label: "Element"
            value: ""
            controlWidth: Theme.sp(150)
            SelectHead {
                id: elSel
                objectName: "inspectorElement"
                anchors.fill: parent
                label: insp.element.label
                menu: insp.menu
                onClicked: insp.elementMenu(elSel)
            }
        }
        PushButton {
            visible: insp.parentElement !== null
            objectName: "inspectorParent"
            height: Theme.sp(22)
            label: "‹ " + (insp.parentElement ? insp.parentElement.label : "")
            fontSize: 11
            onClicked: insp.select(insp.element.parent)
        }
        Rectangle { width: parent.width; height: 1; color: Theme.border }
    }

    Flickable {
        id: flick
        anchors.top: head.bottom; anchors.topMargin: Theme.gap(4)
        anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
        anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
        contentHeight: body.implicitHeight + Theme.gap(12)
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        Column {
            id: body
            width: flick.width
            spacing: 0

            // ---- the player bar: which slot, and Arrange ----
            ARow {
                visible: insp.element.arrange === true
                label: "Slot"
                value: ""
                controlWidth: Theme.sp(150)
                Row {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(4)
                    SelectHead {
                        id: slotSel
                        width: Theme.sp(86); height: Theme.sp(24)
                        label: E.SLOTS.find(s => s.value === insp.slot).label
                        menu: insp.menu
                        onClicked: insp.slotMenu(slotSel)
                    }
                    PushButton {
                        objectName: "inspectorArrange"
                        height: Theme.sp(24)
                        label: Theme.arranging ? "Arranging" : "Arrange"
                        active: Theme.arranging
                        onClicked: if (!Theme.arranging) insp.arrange(insp.slot)
                    }
                }
            }

            Repeater {
                id: rolesRep
                model: insp.element.roles
                RoleRow {
                    required property var modelData
                    label: modelData.l
                    roleName: modelData.r
                    picker: insp.picker
                    menu: insp.menu
                    hostWindow: insp.hostWindow
                    onHoveredChanged: insp.hoveredRole = hovered ? roleName
                                                      : insp.hoveredRole === roleName ? "" : insp.hoveredRole
                }
            }
            Item { width: 1; height: insp.element.roles.length && insp.element.keys.length ? Theme.gap(6) : 0 }
            Repeater {
                id: keysRep
                model: insp.element.keys
                KeyRow {
                    required property var modelData
                    spec: modelData
                    slot: insp.slot
                    menu: insp.menu
                    hostWindow: insp.hostWindow
                }
            }
            // ---- the whole theme: its colours by value ----
            Column {
                width: parent.width
                visible: insp.element.id === "theme"
                readonly property var groups: insp.element.id === "theme" ? Theme.colourGroups(ThemeBackend.palette) : []
                InkText {
                    x: Theme.gap(10)
                    height: Theme.sp(26); verticalAlignment: Text.AlignVCenter
                    text: "Colours in use (" + parent.groups.length + ")"
                    ink: "textSoft"
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightMedium }
                }
                Repeater {
                    model: parent.groups
                    ARow {
                        id: gRow
                        required property var modelData
                        label: modelData.colour
                        value: modelData.count + (modelData.count === 1 ? " place" : " places")
                        controlWidth: Theme.ctl(40)
                        Surface {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radiusMd
                            role: Theme.faceOf("button", gMa.containsMouse, gMa.pressed)
                            borderWidth: 1
                            borderRole: gMa.containsMouse ? "borderStrong" : "border"
                            EntryChip {
                                anchors.centerIn: parent
                                width: Theme.ctl(24); height: Theme.ctl(12)
                                entry: String(Theme.colourFromHex(gRow.modelData.colour))
                            }
                            MouseArea {
                                id: gMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: insp.picker.open(String(Theme.colourFromHex(gRow.modelData.colour)), ({
                                    commit: (c) => insp.recolourGroup(gRow.modelData, c),
                                    preview: (c) => insp.previewGroup(gRow.modelData, c) }))
                            }
                        }
                    }
                }
            }

        }
    }

    function recolourGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c), patch = ({})
        for (let i = 0; i < g.places.length; ++i) patch[g.places[i].role] = out[g.places[i].role]
        AppearanceDraft.setRoles(patch)
    }
    function previewGroup(g, c) {
        const out = Theme.recolour(ThemeBackend.palette, g, c), done = ({})
        for (let i = 0; i < g.places.length; ++i) {
            const r = g.places[i].role
            if (done[r] === undefined) { done[r] = 1; ThemeBackend.previewPaletteColor(r, out[r]) }
        }
    }

    // the rows that name a role, for the reach outlines
    property string hoveredRole: ""

    Shortcut { sequence: "Ctrl+Z"; enabled: insp.visible && !insp.dialog.visible; onActivated: AppearanceDraft.undo() }
    Shortcut { sequence: "Ctrl+Shift+Z"; enabled: insp.visible && !insp.dialog.visible; onActivated: AppearanceDraft.redo() }
    Shortcut { sequence: "Escape"; enabled: insp.visible && !insp.dialog.visible && !Theme.arranging; onActivated: insp.done() }
}

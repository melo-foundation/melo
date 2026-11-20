import QtQuick
import ".."
import "../.."

// A glyph of the theme: the picked one, or any by name with nothing picked;
// Import reads an SVG or a picture (theme-format.md glyphs).
Column {
    id: gr
    width: parent ? parent.width : 300
    property var menu: null
    property var hostWindow: null
    // what the rows read and where they write; tests swap them
    property var settings: typeof ThemeBackend !== "undefined" ? ThemeBackend.authoredSettings : ({})
    property var theirs: (gr.settings, typeof ThemeBackend !== "undefined" ? ThemeBackend.themeValue("glyphs") : undefined)
    property var writer: (k, v) => AppearanceDraft.setKey(k, v)
    property var importer: (path) => ThemeBackend.importGlyph(path)
    property var opener: () => Portal.openFile("editor-glyph-import", "Import glyph", "Images",
                                               ["*.svg", "*.png", "*.webp", "*.jpg", "*.jpeg", "*.gif", "*.bmp"], false)

    // the glyph a pick landed on, when it is one
    readonly property string picked: {
        const it = ThemeEdit.item
        return it && ThemeEdit.isInk(it) && typeof it.name === "string" && Theme.glyphNames.indexOf(it.name) >= 0 ? it.name : ""
    }
    property string chosen: "play"
    readonly property string name: gr.picked.length ? gr.picked : gr.chosen
    readonly property var map: gr.settings && gr.settings.glyphs && typeof gr.settings.glyphs === "object" ? gr.settings.glyphs : ({})
    readonly property var own: gr.map[gr.name]
    readonly property bool isImage: gr.own !== undefined && gr.own !== null && typeof gr.own.image === "string"
    readonly property var names: Theme.glyphNames.slice().sort().map(n => ({ value: n, label: n, sub: gr.map[n] !== undefined ? "own" : "" }))
    // the importer's word on the last file, by glyph name
    property var errors: ({})

    function setGlyph(n, entry) {
        const o = JSON.parse(JSON.stringify(gr.map))
        if (entry === undefined) delete o[n]; else o[n] = entry
        gr.writer("glyphs", o)
    }
    function setOption(key, value) {
        const e = JSON.parse(JSON.stringify(gr.own))
        e[key] = value
        gr.setGlyph(gr.name, e)
    }
    // the file the dialog gave, for the glyph shown when it opened
    property string importFor: ""
    function startImport() { gr.importFor = gr.name; gr.opener() }
    function importFrom(path) {
        const n = gr.importFor.length ? gr.importFor : gr.name
        const r = gr.importer(path) || ({})
        const e = Object.assign({}, gr.errors)
        if (r.ok) { delete e[n]; gr.setGlyph(n, r.entry) }
        else e[n] = "Could not import " + String(path).split("/").pop() + ": " + String(r.error || "not a picture") + ". Pick an SVG or a picture."
        gr.errors = e
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) { if (tag === "editor-glyph-import" && paths.length) gr.importFrom(paths[0]) }
    }

    ARow {
        id: glyphRow
        objectName: "rowGlyph"
        readonly property string themeScope: "editor.glyph"
        label: "Glyph"
        value: gr.own !== undefined ? "Own" : "Built-in"
        valueShown: false
        error: gr.errors[gr.name] || ""
        edited: JSON.stringify(gr.own) !== JSON.stringify(gr.theirs && typeof gr.theirs === "object" ? gr.theirs[gr.name] : undefined)
        controlWidth: Theme.ctl(18) + Theme.sp(100) + importBtn.implicitWidth
                      + (resetBtn.visible ? resetBtn.implicitWidth + Theme.gap(4) : 0) + 3 * Theme.gap(4)
        Row {
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(4)
            Icon {
                anchors.verticalCenter: parent.verticalCenter
                name: gr.name; ink: "text"; size: Theme.ctl(18)
            }
            SearchSelect {
                objectName: "glyphName"
                anchors.right: undefined
                width: Theme.sp(100)
                enabled: gr.picked.length === 0
                options: gr.names
                value: gr.name
                placeholder: gr.name
                popupHeight: 300
                onPicked: (v) => gr.chosen = v
            }
            PushButton {
                id: importBtn
                objectName: "glyphImport"
                height: Theme.sp(22); label: "Import"; fontSize: 11
                onClicked: gr.startImport()
            }
            PushButton {
                id: resetBtn
                objectName: "glyphReset"
                visible: gr.own !== undefined
                height: Theme.sp(22); label: "Built-in"; fontSize: 11
                onClicked: gr.setGlyph(gr.name, undefined)
            }
        }
    }
    ARow {
        objectName: "rowGlyphTint"
        readonly property string themeScope: "editor.glyphTint"
        visible: gr.isImage
        label: "Tint"
        value: gr.isImage && gr.own.tint === true ? "On" : "Off"
        valueShown: false
        controlWidth: Theme.ctl(36)
        MToggle {
            objectName: "glyphTint"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            checked: gr.isImage && gr.own.tint === true
            onToggled: (v) => gr.setOption("tint", v)
        }
    }
    ARow {
        objectName: "rowGlyphPixelated"
        readonly property string themeScope: "editor.glyphPixelated"
        visible: gr.isImage
        label: "Pixelated"
        value: gr.isImage && gr.own.smooth === false ? "On" : "Off"
        valueShown: false
        controlWidth: Theme.ctl(36)
        MToggle {
            objectName: "glyphPixelated"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            checked: gr.isImage && gr.own.smooth === false
            onToggled: (v) => gr.setOption("smooth", !v)
        }
    }
}

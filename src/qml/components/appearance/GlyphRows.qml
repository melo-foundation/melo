import QtQuick
import ".."
import "../.."

// One glyph of the theme, by name: its source, a picture to import (an SVG or a
// picture, theme-format.md glyphs) and an imported picture's Tint and Pixelated.
Column {
    id: gr
    width: parent ? parent.width : 300
    property string name: "play"
    // what the rows read and where they write; tests swap them
    property var settings: typeof ThemeBackend !== "undefined" ? ThemeBackend.authoredSettings : ({})
    property var theirs: (gr.settings, typeof ThemeBackend !== "undefined" ? ThemeBackend.themeValue("glyphs") : undefined)
    property var writer: (k, v) => AppearanceDraft.setKey(k, v)
    property var importer: (path) => ThemeBackend.importGlyph(path)
    // the file dialog's tag: each copy of the rows imports only its own
    property string tag: "editor-glyph-import"
    property var opener: () => Portal.openFile(gr.tag, "Import glyph", "Images",
                                               ["*.svg", "*.png", "*.webp", "*.jpg", "*.jpeg", "*.gif", "*.bmp"], false)

    readonly property var map: gr.settings && gr.settings.glyphs && typeof gr.settings.glyphs === "object" ? gr.settings.glyphs : ({})
    readonly property var own: gr.map[gr.name]
    readonly property bool isImage: gr.own !== undefined && gr.own !== null && typeof gr.own.image === "string"
    // the importer's word on the last file, by glyph name
    property var errors: ({})

    function hasOwn(n) { return gr.map[n] !== undefined }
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
    function startImport(n) { gr.importFor = n || gr.name; gr.opener() }
    function importFrom(path) { gr.importInto(gr.importFor.length ? gr.importFor : gr.name, path) }
    // a file read for glyph `n`, from the dialog or dropped on its cell; true when it took
    function importInto(n, path) {
        const r = gr.importer(path) || ({})
        const e = Object.assign({}, gr.errors)
        if (r.ok) { delete e[n]; gr.setGlyph(n, r.entry) }
        else e[n] = "Could not import " + decodeURIComponent(String(path).split("/").pop()) + ": " + String(r.error || "not a picture") + ". Pick an SVG or a picture."
        gr.errors = e
        return r.ok === true
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) { if (tag === gr.tag && paths.length) gr.importFrom(paths[0]) }
    }

    ARow {
        objectName: "rowGlyph"
        readonly property string themeScope: "editor.glyph"
        label: "Source"
        value: gr.own !== undefined ? "Own" : "Built-in"
        valueShown: false
        edited: JSON.stringify(gr.own) !== JSON.stringify(gr.theirs && typeof gr.theirs === "object" ? gr.theirs[gr.name] : undefined)
        controlWidth: source.width
        SegmentPick {
            id: source
            key: "glyphSource"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            options: [{ value: "own", label: "Own" }, { value: "builtin", label: "Built-in" }]
            value: gr.own !== undefined ? "own" : "builtin"
            onPicked: (v) => {
                if (v === "builtin" && gr.own !== undefined) gr.setGlyph(gr.name, undefined)
                else if (v === "own" && gr.own === undefined) gr.startImport()
            }
        }
    }
    ARow {
        objectName: "rowGlyphPicture"
        readonly property string themeScope: "editor.glyphPicture"
        label: "Picture"
        value: ""
        valueShown: false
        error: gr.errors[gr.name] || ""
        controlWidth: importBtn.implicitWidth
        PushButton {
            id: importBtn
            objectName: "glyphImport"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            height: Theme.sp(22); label: "Import…"; fontSize: 11
            onClicked: gr.startImport()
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

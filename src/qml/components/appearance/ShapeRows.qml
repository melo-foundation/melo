import QtQuick
import ".."
import "../.."

// Window › the window's shape: none, its four corners, a path or a picture,
// the last two drawn and nine-sliced in ShapeEditor (WindowShapeItem.h).
Column {
    id: sr
    width: parent ? parent.width : 300
    property var menu: null
    property var hostWindow: null
    // what the rows read and where they write; tests swap both
    property var settings: typeof ThemeBackend !== "undefined" ? ThemeBackend.authoredSettings : ({})
    property var theirs: (sr.settings, typeof ThemeBackend !== "undefined" ? ThemeBackend.themeValue("windowShape") : undefined)
    property var writer: (k, v) => AppearanceDraft.setKey(k, v)

    readonly property var spec: sr.settings && sr.settings.windowShape && typeof sr.settings.windowShape === "object"
                                ? sr.settings.windowShape : ({})
    readonly property string kind: "corners" in sr.spec ? "corners" : "path" in sr.spec ? "path"
                                 : "image" in sr.spec ? "image" : ""
    readonly property var kinds: [ { value: "", label: "None" }, { value: "corners", label: "Corners" },
                                   { value: "path", label: "Path" }, { value: "image", label: "Image" } ]
    readonly property var cornerStyles: [ { value: "round", label: "Round" }, { value: "cut", label: "Cut" },
                                          { value: "square", label: "Square" } ]

    function write(o) { sr.writer("windowShape", o) }
    function withKey(key, value) {
        const o = JSON.parse(JSON.stringify(sr.spec))
        o[key] = value
        sr.write(o)
    }
    function setKind(k) {
        if (k === sr.kind) return
        const r = Theme.windowRadius, b = Theme.windowRadiusBottom < 0 ? r : Theme.windowRadiusBottom
        sr.write(k === "corners" ? { corners: [{ style: "round", size: r }, { style: "round", size: r },
                                               { style: "round", size: b }, { style: "round", size: b }] }
               : k === "path" ? { path: "M0 0 H120 V60 H0 Z", box: [120, 60], slice: [10, 10, 10, 10] }
               : k === "image" ? { image: "", slice: [0, 0, 0, 0], scale: 1 }
               : ({}))
    }
    function corner(i) { return (sr.spec.corners || [])[i] || ({ style: "round", size: 0 }) }
    function setCorner(i, key, value) {
        const cs = JSON.parse(JSON.stringify(sr.spec.corners || []))
        while (cs.length < 4) cs.push({ style: "round", size: Theme.windowRadius })
        cs[i][key] = value
        sr.withKey("corners", cs)
    }
    // numbers typed with spaces or commas, exactly n of them, or null
    function nums(text, n) {
        const a = String(text).trim().split(/[\s,]+/).map(Number)
        return a.length === n && a.every(x => isFinite(x) && x >= 0) ? a : null
    }
    function labelOf(list, v) {
        for (const o of list) if (o.value === v) return o.label
        return String(v)
    }
    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        sr.menu.openAt(sr.hostWindow, p.x, p.y, rows, from)
    }
    function resetMenu(from) {
        sr.openAt(from, [{ label: "Theme", act: () => sr.write(sr.theirs && typeof sr.theirs === "object" ? sr.theirs : ({})) }])
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            if (tag === "shape-image" && paths.length && sr.kind === "image") sr.withKey("image", WindowCtl.fileUrl(paths[0]))
        }
    }

    ARow {
        id: kindRow
        objectName: "rowWindowShape"
        readonly property string themeScope: "editor.windowShape"
        label: "Window shape"
        value: sr.labelOf(sr.kinds, sr.kind)
        valueShown: false
        edited: JSON.stringify(sr.spec) !== JSON.stringify(sr.theirs && typeof sr.theirs === "object" ? sr.theirs : ({}))
        onResetRequested: (from) => { if (edited) sr.resetMenu(from) }
        SelectHead {
            id: kindSel
            objectName: "shapeKind"
            anchors.fill: parent
            label: kindRow.value
            menu: sr.menu
            onClicked: sr.openAt(kindSel, sr.kinds.map(o => ({ label: o.label, check: o.value === sr.kind,
                                                               act: () => sr.setKind(o.value) })))
        }
    }
    Repeater {
        model: sr.kind === "corners" ? [ { i: 0, l: "Top left" }, { i: 1, l: "Top right" },
                                         { i: 2, l: "Bottom right" }, { i: 3, l: "Bottom left" } ] : []
        ARow {
            id: cRow
            required property var modelData
            objectName: "shapeCorner:" + modelData.i
            readonly property var c: sr.corner(modelData.i)
            label: modelData.l
            value: Math.round(sizeSl.live) + ""
            controlWidth: Theme.sp(80) + Theme.gap(4) + Theme.sp(86)
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                SelectHead {
                    id: styleSel
                    objectName: "cornerStyle:" + cRow.modelData.i
                    width: Theme.sp(80); height: Theme.sp(24)
                    label: sr.labelOf(sr.cornerStyles, String(cRow.c.style || "round"))
                    menu: sr.menu
                    onClicked: sr.openAt(styleSel, sr.cornerStyles.map(o => ({ label: o.label, check: o.value === String(cRow.c.style || "round"),
                                                                               act: () => sr.setCorner(cRow.modelData.i, "style", o.value) })))
                }
                MSlider {
                    id: sizeSl
                    objectName: "cornerSize:" + cRow.modelData.i
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(86); height: Theme.sp(24)
                    from: 0; to: 32; step: 1
                    value: Number(cRow.c.size) || 0
                    onCommitted: (v) => sr.setCorner(cRow.modelData.i, "size", Math.round(v))
                }
            }
        }
    }
    // a path or a picture, drawn with its slice guides
    Item {
        width: sr.width
        visible: sr.kind === "path" || sr.kind === "image"
        height: visible ? shapeEd.implicitHeight + Theme.gap(12) : 0
        ShapeEditor {
            id: shapeEd
            objectName: "shapeEditor"
            readonly property string themeScope: "editor.shapeEditor"
            readonly property string themeLabel: "Window shape"
            x: Theme.gap(10); y: Theme.gap(6)
            width: parent.width - Theme.gap(16)
            spec: sr.spec
            onChanged: (next) => sr.write(next)
        }
    }
    // a list of numbers typed in one field: the box, the slices, the scale
    component NumsRow: ARow {
        id: nr
        property var host: null
        property string key
        property int count: 2
        property var fallback: []
        readonly property var now: {
            const v = nr.host ? nr.host.spec[nr.key] : undefined
            return v === undefined || v === null ? nr.fallback : typeof v === "number" ? [v] : Array.from(v)
        }
        valueShown: false
        controlWidth: Theme.sp(110)
        Surface {
            anchors.fill: parent
            radius: Theme.radiusMd
            role: "input"; borderWidth: 1
            borderRole: nIn.activeFocus ? "borderStrong" : "border"
            TextInput {
                id: nIn
                objectName: "shapeNums:" + nr.key
                anchors.fill: parent
                anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text
                clip: true
                selectByMouse: true
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: { "tnum": 1 } }
                text: nr.now.join(" ")
                onEditingFinished: nr.commit(text)
            }
        }
        function commit(t) {
            const n = nr.host.nums(t, nr.count)
            if (n === null) { nIn.text = nr.now.join(" "); return }
            if (n.join(" ") !== nr.now.join(" ")) nr.host.withKey(nr.key, nr.count === 1 ? n[0] : n)
        }
    }
    NumsRow {
        objectName: "rowShapeBox"
        readonly property string themeScope: "editor.shapeBox"
        visible: sr.kind === "path"
        label: "Box"
        host: sr; key: "box"; count: 2; fallback: [200, 160]
    }
    NumsRow {
        objectName: "rowShapeSlice"
        readonly property string themeScope: "editor.shapeSlice"
        visible: sr.kind === "path" || sr.kind === "image"
        label: "Slice"
        host: sr; key: "slice"; count: 4; fallback: [0, 0, 0, 0]
    }
    NumsRow {
        objectName: "rowShapeScale"
        readonly property string themeScope: "editor.shapeScale"
        visible: sr.kind === "image"
        label: "Image scale"
        host: sr; key: "scale"; count: 1; fallback: [1]
    }
    ARow {
        id: fitRow
        objectName: "rowShapeFit"
        readonly property string themeScope: "editor.shapeFit"
        readonly property var fits: [ { value: "squeeze", label: "Squeeze" }, { value: "crop", label: "Keep edges" } ]
        visible: sr.kind === "path" || sr.kind === "image"
        label: "Fit"
        value: sr.labelOf(fitRow.fits, String(sr.spec.fit || "squeeze"))
        valueShown: false
        SelectHead {
            id: fitSel
            objectName: "shapeFit"
            anchors.fill: parent
            label: fitRow.value
            menu: sr.menu
            onClicked: sr.openAt(fitSel, fitRow.fits.map(o => ({ label: o.label, check: o.value === String(sr.spec.fit || "squeeze"),
                                                                 act: () => sr.withKey("fit", o.value) })))
        }
    }
}

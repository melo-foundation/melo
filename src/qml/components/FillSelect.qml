import QtQuick
import QtQuick.Window
import ".."

MeloWindow {
    id: sel
    property var picker: null
    title: "melo fill"
    heading: "Fill"
    flags: Qt.Dialog | Qt.FramelessWindowHint
    minimumWidth: Theme.sp(300)
    minimumHeight: Theme.ctl(180)

    property bool onlyShape: false
    property bool onlyPalette: false
    property bool onlyFilter: false
    readonly property bool filtersApply: picker !== null && (picker.layerAt > 0 || picker.filtersOnly)
    onFiltersApplyChanged: if (!filtersApply) onlyFilter = false
    readonly property int mostKinds: picker ? picker.sourceModes.length : 0
    readonly property var kinds: {
        const all = picker ? picker.sourceModes : []
        const out = []
        for (let i = 0; i < all.length; ++i) {
            const k = all[i]
            const isF = Theme.isFilter(k)
            if (isF && !filtersApply) continue
            if (onlyFilter && !isF) continue
            if (onlyShape && !Theme.fillShape(k)) continue
            if (onlyPalette && !Theme.fillPalette(k)) continue
            out.push(k)
        }
        return out
    }
    readonly property var underLayers: !filtersApply ? []
        : picker.filtersOnly ? [picker.filterSample].concat(picker.layerEntries().slice(0, picker.layerAt))
        : [picker.layerEntries()[picker.layerAt - 1]]
    readonly property var under: underLayers.length ? underLayers[underLayers.length - 1] : null

    function openBeside() {
        applyGlass()
        if (picker && picker.visible) {
            width = Math.max(minimumWidth, Math.round(Theme.sp(460)))
            height = Math.max(minimumHeight, Math.round(chromeHeight + fillBody.mostWanted + pad + padB))
            x = picker.x + picker.width + Theme.gap(8)
            y = picker.y
        }
        visible = true
        requestActivate()
    }
    Connections {
        target: sel.visible && sel.picker ? sel.picker : null
        function onVisibleChanged() { if (!sel.picker.visible) sel.visible = false }
    }

    readonly property real pad: Theme.inset("tool", "top")
    readonly property real padB: Theme.inset("tool", "bottom")
    readonly property real gap: Theme.gap(6)
    readonly property bool compact: width < Theme.sp(420)
    readonly property real tileHeight: Theme.ctl(compact ? 18 : 26) + Theme.fs(12) + Theme.gap(2)

    Item {
        id: fillBody
        objectName: "fillSelectBody"
        parent: sel.body
        anchors.fill: parent
        anchors.leftMargin: Theme.inset("tool", "left"); anchors.rightMargin: Theme.inset("tool", "right")
        anchors.topMargin: sel.pad; anchors.bottomMargin: sel.padB

        Row {
            id: filters
            objectName: "fillFilters"
            width: parent.width
            spacing: Theme.gap(4)
            component Chip: SelectTab {
                signal toggled()
                property bool on: false
                style: Theme.toggles === "segment" ? "button" : Theme.toggles
                active: on
                hover: cMa.containsMouse; pressed: cMa.pressed
                fontSize: 9
                width: Theme.ctl(64); height: Theme.ctl(20)
                MouseArea { id: cMa; anchors.fill: parent; hoverEnabled: true; onClicked: parent.toggled() }
            }
            Chip { objectName: "fillFilter_shape"; label: "shape"; on: sel.onlyShape
                   visible: !(sel.picker && sel.picker.filtersOnly)
                   onToggled: sel.onlyShape = !sel.onlyShape }
            Chip { objectName: "fillFilter_palette"; label: "palette"; on: sel.onlyPalette
                   visible: !(sel.picker && sel.picker.filtersOnly)
                   onToggled: sel.onlyPalette = !sel.onlyPalette }
            Chip { objectName: "fillFilter_filter"; label: "filter"; on: sel.onlyFilter
                   visible: sel.filtersApply && !(sel.picker && sel.picker.filtersOnly)
                   onToggled: sel.onlyFilter = !sel.onlyFilter }
        }

        Grid {
            id: grid
            objectName: "fillGrid"
            anchors.top: filters.bottom
            anchors.topMargin: sel.gap
            width: parent.width
            readonly property real widestLabel: {
                let w = 0
                for (const t of labelProbe.children) if (t.text !== undefined) w = Math.max(w, Math.ceil(t.implicitWidth))
                return w
            }
            Item {
                id: labelProbe
                visible: false; width: 0; height: 0
                Repeater {
                    model: sel.kinds
                    InkText { required property string modelData; text: Theme.sourceName(modelData); font { pixelSize: Theme.fs(9); family: Theme.fontFamily } }
                }
            }
            columns: Math.max(1, Math.floor((width + Theme.gap(4))
                / (Math.max(Theme.ctl(sel.compact ? 42 : 48), Theme.fs(9) * (sel.compact ? 4.6 : 5.3), widestLabel + Theme.gap(2)) + Theme.gap(4))))
            columnSpacing: Theme.gap(4); rowSpacing: Theme.gap(3)
            readonly property int rowCount: Math.ceil(sel.kinds.length / columns)
            readonly property real wantedHeight: heightFor(sel.kinds.length)
            function heightFor(n) { const r = Math.ceil(n / columns); return r * sel.tileHeight + Math.max(0, r - 1) * Theme.gap(3) }

            Repeater {
                model: sel.kinds
                Item {
                    id: tile
                    required property string modelData
                    readonly property string kind: modelData
                    objectName: "fillTile_" + kind
                    readonly property bool on: sel.picker && sel.picker.sourceMode === kind
                    width: (grid.width - (grid.columns - 1) * Theme.gap(4)) / grid.columns
                    height: sel.tileHeight
                    Checker { anchors.fill: parent; anchors.bottomMargin: Theme.fs(12) + Theme.gap(2) }
                    Item {
                        id: face
                        anchors.fill: parent; anchors.bottomMargin: Theme.fs(12) + Theme.gap(2)
                        Rectangle {
                            anchors.fill: parent
                            visible: tile.kind === "colour"
                            color: sel.picker ? sel.picker.colour1 : "transparent"
                        }
                        Row {
                            anchors.fill: parent
                            visible: tile.kind === "adaptive"
                            Rectangle { width: parent.width / 2; height: parent.height
                                        color: sel.picker ? Theme.adapt(Qt.rgba(0.5, 0.5, 0.5, 1),
                                            Qt.vector4d(sel.picker.adHue, sel.picker.adLum, sel.picker.adSat, 1)) : "transparent" }
                            Rectangle { width: parent.width / 2; height: parent.height
                                        color: sel.picker ? Theme.adapt(Qt.rgba(1, 1, 1, 1),
                                            Qt.vector4d(sel.picker.adHue, sel.picker.adLum, sel.picker.adSat, 1)) : "transparent" }
                        }
                        Item {
                            width: 0; height: 0; clip: true
                            Loader {
                                id: shapePreview
                                width: face.width; height: face.height
                                active: Theme.fillShape(tile.kind)
                                sourceComponent: Item {
                                    layer.enabled: true
                                    Rectangle {
                                        x: Theme.gap(2); y: Theme.gap(2)
                                        width: parent.width * 0.45 - Theme.gap(2)
                                        height: parent.height - Theme.gap(4)
                                        radius: height * 0.3; color: "white"
                                    }
                                    Text {
                                        x: parent.width * 0.48; width: parent.width * 0.52; height: parent.height
                                        text: "A"; color: "white"
                                        horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
                                        font { pixelSize: Math.max(Theme.fs(12), face.height - Theme.gap(2)); family: Theme.fontFamily; bold: true }
                                    }
                                }
                            }
                        }
                        StyledFill {
                            anchors.fill: parent
                            visible: Theme.isFilter(tile.kind) && sel.under !== null
                            kind: "colour"
                            local: true
                            layers: sel.under !== null && Theme.isFilter(tile.kind)
                                    ? Theme.layersOf({ layers: sel.underLayers.concat([({ source: tile.kind })]) }) : null
                        }
                        StyledFill {
                            anchors.fill: parent
                            visible: Theme.isStyled(tile.kind)
                            kind: tile.kind
                            mask: shapePreview.item
                            lineHeightPx: Theme.fillShape(tile.kind) ? face.height : 0
                            params: sel.picker ? sel.picker.liveParams : Theme.styledOf(null)
                            local: true
                            colourA: sel.picker ? sel.picker.colour1 : "#ffffff"
                            opacity: sel.picker ? sel.picker.colour1.a : 1
                        }
                    }
                    Rectangle {
                        anchors.fill: face
                        color: "transparent"
                        radius: Theme.radii.small
                        border.color: tile.on ? Theme.accent : Theme.border
                        border.width: tile.on ? 2 : 1
                    }
                    InkText {
                        objectName: "fillLabel_" + tile.kind
                        anchors.top: face.bottom; anchors.topMargin: 1
                        anchors.horizontalCenter: parent.horizontalCenter
                        width: parent.width; elide: Text.ElideRight; horizontalAlignment: Text.AlignHCenter
                        text: Theme.sourceName(tile.kind)
                        ink: tile.on ? "text" : "textDim"
                        font { pixelSize: Theme.fs(9); family: Theme.fontFamily }
                    }
                    MouseArea {
                        anchors.fill: parent
                        onClicked: if (sel.picker) { sel.picker.sourceMode = tile.kind; sel.picker.livePreview() }
                    }
                }
            }
        }
        readonly property real wanted: filters.height + sel.gap + grid.wantedHeight
        readonly property real mostWanted: Math.max(wanted, filters.height + sel.gap + grid.heightFor(sel.mostKinds))
    }
    property bool settling: false
    Timer { id: settleEnd; interval: 300; onTriggered: sel.settling = false }
    onVisibleChanged: if (visible) { settling = true; settleEnd.restart(); fitHeight() }
    function fitHeight() {
        height = Math.max(minimumHeight, Math.round(chromeHeight + fillBody.mostWanted + sel.pad + padB))
    }
    Connections {
        target: sel.visible && sel.settling ? fillBody : null
        function onMostWantedChanged() { sel.fitHeight() }
    }
}

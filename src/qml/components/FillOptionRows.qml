import QtQuick
import ".."
import "appearance/elements.js" as E

// A fill kind's own options as rows: a slider, a toggle, a tint's end or a palette's colours each.
// The fill cog's window shows them for a fill; the colour picker shows a filter's in its own column.
Column {
    id: rows
    property var editor: null   // the ColorPicker
    // the name and value columns: the picker's own rows' widths where these sit among them
    property real labelWidth: Theme.sp(72)
    property real valueWidth: Theme.sp(48)
    // the list a `menu` option opens: the editor's, or one of its own
    property QtObject menu: null
    readonly property var dropMenu: menu !== null ? menu : ownMenu.item
    Loader { id: ownMenu; active: rows.menu === null && rows.options.some(o => o.menu === true); source: "DropMenu.qml" }
    readonly property var options: !editor ? [] : editor.sourceMode === "tint" ? Theme.tintEndOptions
        : editor.sourceMode === "palette" ? Theme.fillOptions("palette").concat([{ name: "pal", label: "colours", swatches: true }])
        : editor.sourceMode === "posterize" ? Theme.fillOptions("posterize").concat([{ name: "pal", label: "colours", swatches: true, when: { style: 3 } }])
        : editor.sourceMode === "dither" ? Theme.fillOptions("dither").concat([{ name: "pal", label: "chosen", swatches: true, when: { set: 1 } }])
        : Theme.fillOptions(editor.sourceMode)
    spacing: Theme.gap(2)
    Repeater {
        model: rows.options
        Item {
            id: optRow
            required property var modelData
            objectName: "fillOption_" + modelData.name
            readonly property real amount: rows.editor ? rows.editor.optionOf(modelData.name) : 0
            function apply(v) { if (rows.editor) rows.editor.setOption(modelData.name, v) }
            // A row shows when the option it waits on says so: `when` names
            // one option and the value (or list of values) it has to hold, or with "Not" after it one it must not
            readonly property bool shown: {
                const w = modelData.when
                if (!w || !rows.editor) return true
                for (const k in w) {
                    const not = k.endsWith("Not"), v = Math.round(rows.editor.optionOf(not ? k.slice(0, -3) : k))
                    const hit = Theme.isList(w[k]) ? w[k].indexOf(v) >= 0 : v === w[k]
                    if (not ? hit : !hit) return false
                }
                return true
            }
            // a toggle with too many choices for a strip, or one wider than the room beside its label: a dropdown
            readonly property bool hasChoices: Theme.isList(modelData.toggle)
            readonly property bool stripFits: strip.implicitWidth <= width - rows.labelWidth - Theme.gap(8)
            readonly property bool isMenu: hasChoices && (modelData.menu === true || !stripFits)
            readonly property bool isToggle: hasChoices && !isMenu
            // the choices offered, and the one held even if it is not among them
            readonly property var offeredChoices: !hasChoices ? [] : modelData.toggle.filter((w, i) => !modelData.offered
                || modelData.offered.indexOf(i) >= 0 || i === Math.round(amount))
            // a palette's colours, a swatch each
            readonly property bool isSwatches: modelData.swatches === true
            readonly property var shownPalette: isSwatches && rows.editor ? Theme.filterColours(rows.editor.sourceMode, rows.editor.stOwn, true, true) : []
            // a tint's colours between its ends: a swatch each, and + and - to add one or take the last
            readonly property bool isMids: modelData.mids === true
            readonly property var mids: isMids && rows.editor ? Theme.tintMids(rows.editor.stOwn) : []
            // a tint end: its role, and a swatch that opens a colour picker
            readonly property bool isEnd: modelData.fallback !== undefined || isSwatches || isMids
            readonly property bool isTintEnd: modelData.fallback !== undefined
            readonly property var end: isTintEnd && rows.editor ? rows.editor.tintEnd(modelData.name) : undefined
            visible: shown
            width: rows.width
            height: shown ? Theme.ctl(24) : 0
            InkText {
                id: optName
                anchors.verticalCenter: parent.verticalCenter
                width: rows.labelWidth
                text: optRow.modelData.label
                ink: "textDim"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            Row {
                visible: optRow.isMids
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(2)
                Repeater {
                    model: optRow.mids.length
                    Rectangle {
                        id: midSw
                        required property int index
                        objectName: "tintMid_" + index
                        width: Theme.ctl(14); height: Theme.ctl(20); radius: Theme.radii.small
                        color: Theme.tintEndColour(optRow.mids[index], "text", true)
                        readonly property bool editing: rows.editor !== null && rows.editor.endEdit !== null
                                                        && rows.editor.endEdit.name === "mid" && rows.editor.endEdit.index === index
                        border.width: editing ? 2 : 1
                        border.color: editing ? Theme.accent : midMa.containsMouse ? Theme.borderStrong : Theme.border
                        MouseArea {
                            id: midMa
                            anchors.fill: parent; hoverEnabled: true
                            onClicked: rows.editor.editEnd({ name: "mid", index: midSw.index })
                        }
                    }
                }
                IconButton {
                    objectName: optRow.isMids ? "tintMidRemove" : ""
                    visible: optRow.mids.length > 0
                    anchors.verticalCenter: parent.verticalCenter
                    name: "minus"; size: Theme.glyph(9); ink: "textDim"
                    framed: true; frameWidth: Theme.ctl(20); frameHeight: Theme.ctl(20)
                    MouseArea { anchors.fill: parent; onClicked: rows.editor.removeTintMid() }
                }
                IconButton {
                    objectName: optRow.isMids ? "tintMidAdd" : ""
                    visible: optRow.mids.length < Theme.tintMidsMost
                    anchors.verticalCenter: parent.verticalCenter
                    name: "plus"; size: Theme.glyph(9); ink: "textDim"
                    framed: true; frameWidth: Theme.ctl(20); frameHeight: Theme.ctl(20)
                    MouseArea { anchors.fill: parent; onClicked: rows.editor.addTintMid() }
                }
            }
            Row {
                visible: optRow.isSwatches
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(2)
                Repeater {
                    model: optRow.shownPalette.length
                    Rectangle {
                        id: palSw
                        required property int index
                        objectName: "palColour_" + index
                        width: Theme.ctl(14); height: Theme.ctl(20); radius: Theme.radii.small
                        // an unpicked slot, once two are picked, is empty: a frame with a plus, to pick
                        readonly property bool empty: !optRow.shownPalette[index]
                        color: optRow.shownPalette[index] || "transparent"
                        readonly property bool editing: rows.editor !== null && rows.editor.endEdit !== null
                                                        && rows.editor.endEdit.name === "pal" && rows.editor.endEdit.index === index
                        border.width: editing ? 2 : 1
                        border.color: editing ? Theme.accent : palMa.containsMouse ? Theme.borderStrong : Theme.border
                        Icon {
                            visible: palSw.empty
                            anchors.centerIn: parent
                            name: "plus"; size: Theme.glyph(9); ink: "textDim"
                        }
                        MouseArea {
                            id: palMa
                            anchors.fill: parent; hoverEnabled: true
                            onClicked: rows.editor.editEnd({ name: "pal", index: palSw.index })
                        }
                    }
                }
            }
            InkText {
                visible: optRow.isEnd && !optRow.isSwatches && !optRow.isMids
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: endSwatch.left; anchors.rightMargin: Theme.gap(8)
                text: optRow.isTintEnd ? E.roleLabel(Theme.tintEndRole(optRow.end, optRow.modelData.fallback)) : ""
                ink: "textDim"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            Rectangle {
                id: endSwatch
                objectName: "tintEnd_" + optRow.modelData.name
                visible: optRow.isEnd && !optRow.isSwatches && !optRow.isMids
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(40); height: Theme.ctl(20); radius: Theme.radii.small
                color: optRow.isTintEnd ? Theme.tintEndColour(optRow.end, optRow.modelData.fallback, true) : "transparent"
                readonly property bool editing: rows.editor !== null && rows.editor.endEdit !== null
                                                && rows.editor.endEdit.name === optRow.modelData.name
                border.width: editing ? 2 : 1
                border.color: editing ? Theme.accent : endMa.containsMouse ? Theme.borderStrong : Theme.border
                MouseArea {
                    id: endMa
                    anchors.fill: parent; hoverEnabled: true
                    onClicked: rows.editor.editEnd({ name: optRow.modelData.name, fallback: optRow.modelData.fallback })
                }
            }
            InkText {
                id: optVal
                visible: !optRow.isToggle && !optRow.isMenu && !optRow.isEnd
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: parent.right
                width: rows.valueWidth
                horizontalAlignment: Text.AlignRight
                // an integer step is an integer: 48 pixels, not 48.00
                text: optRow.isEnd ? "" : (optRow.modelData.zero !== undefined && optRow.amount === 0 ? optRow.modelData.zero
                    : optRow.modelData.step >= 1 ? String(Math.round(optRow.amount))
                                                 : optRow.amount.toFixed(2))
                    + (optRow.modelData.unit !== undefined ? optRow.modelData.unit : "")
                ink: "textDim"
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            SelectHead {
                id: optMenuHead
                objectName: "fillMenu_" + optRow.modelData.name
                visible: optRow.isMenu
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: parent.right
                width: Theme.sp(120); height: Theme.ctl(20)
                label: optRow.isMenu ? optRow.modelData.toggle[Math.round(optRow.amount)] || "" : ""
                menu: rows.dropMenu
                onClicked: {
                    const m = rows.dropMenu
                    if (!m) return
                    const p = optMenuHead.mapToItem(null, 0, optMenuHead.height + 2)
                    const held = Math.round(optRow.amount)
                    m.openAt(optMenuHead.Window.window, p.x, p.y, optRow.offeredChoices.map((w) => {
                        const i = optRow.modelData.toggle.indexOf(w)
                        return { label: w, check: i === held, act: () => optRow.apply(i) } }), optMenuHead)
                }
            }
            // A toggle: two words, the one held lit
            ChoiceStrip {
                id: strip
                visible: optRow.isToggle && !optRow.isEnd
                anchors.verticalCenter: parent.verticalCenter
                anchors.right: parent.right
                // built for any list, shown or not: its width decides between strip and dropdown
                model: !optRow.hasChoices ? [] : optRow.offeredChoices
                prefix: "fillToggle_" + optRow.modelData.name + "_"
                value: optRow.isToggle ? optRow.modelData.toggle[Math.round(optRow.amount)] || "" : ""
                onPicked: (choice, index) => optRow.apply(optRow.modelData.toggle.indexOf(choice))
            }
            MSlider {
                visible: !optRow.isToggle && !optRow.isMenu && !optRow.isEnd
                anchors.verticalCenter: parent.verticalCenter
                anchors.left: optName.right
                anchors.leftMargin: Theme.gap(8)
                anchors.right: optVal.left
                anchors.rightMargin: Theme.gap(8)
                // a toggle row has no range; the slider it hides still binds
                from: optRow.isToggle || optRow.isMenu || optRow.isEnd ? 0 : optRow.modelData.from
                to: optRow.isToggle || optRow.isMenu || optRow.isEnd ? 1 : optRow.modelData.to
                step: optRow.isToggle || optRow.isMenu || optRow.isEnd ? 1 : optRow.modelData.step
                value: optRow.amount
                onLiveChanged: optRow.apply(live)
                onCommitted: (v) => optRow.apply(v)
            }
        }
    }
}

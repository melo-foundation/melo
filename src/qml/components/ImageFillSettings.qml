import QtQuick
import ".."

Column {
    id: root
    objectName: "imageFillSettings"
    property var picker: null
    readonly property int fit: picker ? picker.optionOf("fit") : 0
    readonly property int anchor: picker ? picker.optionOf("anchor") : 0
    readonly property bool sliced: fit === 5
    readonly property real focusX: picker && picker.optionOf("focusX") >= 0 ? picker.optionOf("focusX") : (anchor % 3) / 2
    readonly property real focusY: picker && picker.optionOf("focusY") >= 0 ? picker.optionOf("focusY") : Math.floor(anchor / 3) / 2
    spacing: Theme.gap(8)

    function setFit(value) {
        if (!picker) return
        if ((fit === 0 && value !== 0) || value === 5) picker.layerSpace = "item"
        picker.setOption("fit", value)
        picker.livePreview()
    }
    function pick(x, y) {
        if (!picker || sliced) return
        picker.setOption("focusX", Math.max(0, Math.min(1, x)))
        picker.setOption("focusY", Math.max(0, Math.min(1, y)))
    }
    function resetFocus() {
        if (!picker) return
        picker.setOption("focusX", -1); picker.setOption("focusY", -1)
    }
    function cutPair(first, last, size) {
        const factor = Math.min(1, Math.max(size - 1, 0) / Math.max(first + last, 0.0001))
        return [first * factor, last * factor]
    }

    readonly property var drive: picker ? Theme.driveOf(picker.stOwn) : null
    function setDrive(key, value) {
        if (!picker) return
        const o = Object.assign({}, picker.stOwn)
        delete o.angleFrom; delete o.angleMin; delete o.angleMax
        if (key === "by" && value === "") delete o.drive
        else {
            const d = Object.assign({ by: "volume" }, o.drive && typeof o.drive === "object" ? o.drive : ({}))
            if (JSON.stringify(d[key]) === JSON.stringify(value)) return
            if (value === null) delete d[key]; else d[key] = value
            if (key === "effect" || key === "frames") { delete d.from; delete d.to }
            o.drive = d
        }
        picker.stOwn = o
        picker.livePreview()
    }

    Grid {
        width: parent.width
        columns: 3; spacing: Theme.gap(3)
        Repeater {
            model: Theme.imageFits
            Surface {
                required property int index
                required property string modelData
                objectName: "imageFit_" + index
                readonly property bool on: root.fit === index
                width: (root.width - Theme.gap(6)) / 3; height: Theme.ctl(23)
                radius: Theme.radii.small
                role: on ? "accent" : Theme.faceOf("button", fitMouse.containsMouse)
                borderRole: on ? "accent" : "border"; borderWidth: 1
                activeFocusOnTab: true
                Accessible.role: Accessible.Button; Accessible.name: modelData
                Accessible.checkable: true; Accessible.checked: on
                Accessible.onPressAction: root.setFit(index)
                Keys.onSpacePressed: root.setFit(index)
                Keys.onReturnPressed: root.setFit(index)
                InkText { anchors.centerIn: parent; text: parent.modelData
                          ink: parent.on ? "textOnAccent" : "textDim"; font.pixelSize: Theme.fs(11) }
                MouseArea { id: fitMouse; anchors.fill: parent; hoverEnabled: true; onClicked: root.setFit(parent.index) }
            }
        }
    }
    readonly property real labelW: {
        let w = Theme.ctl(52)
        for (const t of labelProbe.children) if (t.text !== undefined) w = Math.max(w, Math.ceil(t.implicitWidth) + Theme.gap(4))
        return w
    }
    Item {
        id: labelProbe
        visible: false; width: 0; height: 0
        Repeater {
            model: ["pixels", "repeat", "scale", "driven by", "effect", "direction", "axis", "frames", "from", "to", "rate", "steps"]
            InkText { required property string modelData; text: modelData; font.pixelSize: Theme.fs(11) }
        }
    }
    component OptionGrid: Grid {
        property int options: 0
        spacing: Theme.gap(3)
        readonly property real widest: {
            let w = 0
            for (const c of children) if (c.need !== undefined) w = Math.max(w, c.need)
            return w
        }
        columns: Math.max(1, Math.min(options, Math.floor((width + spacing) / (Math.max(1, widest) + spacing))))
        readonly property real cellW: (width - spacing * (columns - 1)) / columns
    }
    component Choices: Row {
        id: ch
        property string option
        property var labels: []
        readonly property int at: root.picker ? root.picker.optionOf(option) : 0
        width: parent.width
        spacing: Theme.gap(3)
        InkText { width: root.labelW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  text: ch.option === "pixels" ? "pixels" : "repeat"; ink: "textDim"; font.pixelSize: Theme.fs(11) }
        OptionGrid {
            id: chGrid
            width: ch.width - root.labelW - ch.spacing
            options: ch.labels.length
            Repeater {
                model: ch.labels
                Surface {
                    required property int index
                    required property string modelData
                    objectName: "image_" + ch.option + "_" + index
                    readonly property bool on: ch.at === index
                    readonly property real need: chWord.implicitWidth + Theme.gap(10)
                    width: chGrid.cellW; height: Theme.ctl(23)
                    radius: Theme.radii.small
                    role: on ? "accent" : Theme.faceOf("button", chMouse.containsMouse)
                    borderRole: on ? "accent" : "border"; borderWidth: 1
                    InkText { id: chWord; anchors.centerIn: parent; text: parent.modelData
                              ink: parent.on ? "textOnAccent" : "textDim"; font.pixelSize: Theme.fs(11) }
                    MouseArea { id: chMouse; anchors.fill: parent; hoverEnabled: true
                                onClicked: if (root.picker) root.picker.setOption(ch.option, parent.index) }
                }
            }
        }
    }
    component DriveChoices: Row {
        id: dc
        property string label
        property string key
        property var values: []
        property var labels: values
        property int at: 0
        width: parent.width
        spacing: Theme.gap(3)
        InkText { width: root.labelW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  text: dc.label; ink: "textDim"; font.pixelSize: Theme.fs(11) }
        OptionGrid {
            id: dcGrid
            width: dc.width - root.labelW - dc.spacing
            options: dc.labels.length
            Repeater {
                model: dc.labels
                Surface {
                    required property int index
                    required property string modelData
                    objectName: "drive_" + dc.key + "_" + index
                    readonly property bool on: dc.at === index
                    readonly property real need: dcWord.implicitWidth + Theme.gap(10)
                    width: dcGrid.cellW; height: Theme.ctl(23)
                    radius: Theme.radii.small
                    role: on ? "accent" : Theme.faceOf("button", dcMouse.containsMouse)
                    borderRole: on ? "accent" : "border"; borderWidth: 1
                    activeFocusOnTab: true
                    Accessible.role: Accessible.Button; Accessible.name: dc.label + " " + modelData
                    Accessible.checkable: true; Accessible.checked: on
                    Accessible.onPressAction: root.setDrive(dc.key, dc.values[index])
                    Keys.onSpacePressed: root.setDrive(dc.key, dc.values[index])
                    InkText { id: dcWord; anchors.centerIn: parent; text: parent.modelData
                              ink: parent.on ? "textOnAccent" : "textDim"; font.pixelSize: Theme.fs(11) }
                    MouseArea { id: dcMouse; anchors.fill: parent; hoverEnabled: true
                                onClicked: root.setDrive(dc.key, dc.values[parent.index]) }
                }
            }
        }
    }
    component DriveSlider: Row {
        id: ds
        property string label
        property string key
        property var value: 0
        property real from: 0
        property real to: 1
        property real step: 0.01
        property string unit: ""
        readonly property bool pair: Theme.isList(value)
        width: parent.width
        spacing: Theme.gap(3)
        readonly property real valueW: Theme.ctl(40)
        readonly property real slideW: (width - root.labelW - (pair ? 2 : 1) * valueW - (pair ? 4 : 2) * spacing) / (pair ? 2 : 1)
        function text(v) {
            return ds.unit === "°" ? Math.round(v) + "°" : ds.step >= 1 ? String(Math.round(v)) : v.toFixed(2) + ds.unit
        }
        function put(i, v) {
            v = Math.round(v / ds.step) * ds.step
            v = Number(v.toFixed(3))
            if (!ds.pair) { root.setDrive(ds.key, v); return }
            const out = [ds.value[0], ds.value[1]]
            out[i] = v
            root.setDrive(ds.key, out)
        }
        InkText { width: root.labelW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  text: ds.label; ink: "textDim"; font.pixelSize: Theme.fs(11) }
        Repeater {
            model: ds.pair ? 2 : 1
            Row {
                required property int index
                spacing: ds.spacing
                MSlider {
                    id: dsS
                    objectName: "drive_" + ds.key + (ds.pair ? "_" + parent.index : "")
                    width: ds.slideW; height: Theme.ctl(23)
                    from: ds.from; to: ds.to; step: ds.step
                    value: ds.pair ? ds.value[parent.index] : ds.value
                    onLiveChanged: if (dragging) ds.put(parent.index, live)
                    onCommitted: (v) => ds.put(parent.index, v)
                }
                InkText { width: ds.valueW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                          horizontalAlignment: Text.AlignRight
                          text: ds.text(dsS.live); ink: "textDim"; font.pixelSize: Theme.fs(11) }
            }
        }
    }
    Choices { visible: !root.sliced; option: "pixels"; labels: ["smooth", "sharp"] }
    Choices { visible: root.fit === 0; option: "repeat"; labels: ["both", "across", "down"] }
    Row {
        width: parent.width
        visible: root.fit === 0 || root.fit === 4
        spacing: Theme.gap(3)
        readonly property real pixelScale: root.picker ? root.picker.optionOf("pixelScale") : 0
        InkText { width: root.labelW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  text: "scale"; ink: "textDim"; font.pixelSize: Theme.fs(11) }
        MSlider {
            id: scaleS
            objectName: "imagePixelScale"
            width: parent.width - root.labelW - Theme.ctl(40) - 2 * parent.spacing; height: Theme.ctl(23)
            from: 0; to: 16; step: 0.05
            value: parent.pixelScale
            onCommitted: (v) => { if (root.picker) root.picker.setOption("pixelScale", Math.round(v * 100) / 100) }
        }
        InkText { width: Theme.ctl(40); height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  horizontalAlignment: Text.AlignRight
                  text: scaleS.live <= 0.001 ? "auto" : "×" + scaleS.live.toFixed(2); ink: "textDim"; font.pixelSize: Theme.fs(11) }
    }
    Row {
        width: parent.width
        spacing: Theme.gap(8)
        Column {
            id: anchorBox
            width: Theme.ctl(72)
            visible: !root.sliced
            spacing: Theme.gap(4)
            InkText { text: "anchor"; font.pixelSize: Theme.fs(11); ink: "textDim"; height: Theme.ctl(18) }
            Grid {
                columns: 3; spacing: Theme.ctl(3)
                Repeater {
                    model: ["upLeft", "up", "upRight", "left", "centre", "right", "downLeft", "down", "downRight"]
                    Surface {
                        required property int index
                        required property string modelData
                        objectName: "imageAnchor_" + index
                        readonly property bool on: root.anchor === index
                        width: Theme.ctl(22); height: Theme.ctl(22)
                        radius: Theme.radii.small
                        role: on ? "accent" : Theme.faceOf("button", anchorMouse.containsMouse)
                        borderRole: on ? "accent" : "border"; borderWidth: 1
                        activeFocusOnTab: true
                        Accessible.role: Accessible.Button; Accessible.name: Theme.imageAnchors[index]
                        Accessible.checkable: true; Accessible.checked: on
                        Accessible.onPressAction: root.picker.setOption("anchor", index)
                        Keys.onSpacePressed: root.picker.setOption("anchor", index)
                        Keys.onReturnPressed: root.picker.setOption("anchor", index)
                        Icon { anchors.centerIn: parent; name: parent.modelData; size: Theme.glyph(12)
                               ink: parent.on ? "textOnAccent" : "textDim" }
                        MouseArea { id: anchorMouse; anchors.fill: parent; hoverEnabled: true
                                    onClicked: root.picker.setOption("anchor", parent.index) }
                    }
                }
            }
        }
        Column {
            width: root.width - (root.sliced ? 0 : anchorBox.width + Theme.gap(8))
            spacing: Theme.gap(4)
            Item {
                width: parent.width; height: Theme.ctl(18)
                InkText { anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
                          text: root.sliced ? "slices · px" : "zoom point"; ink: "textDim"; font.pixelSize: Theme.fs(11) }
                Surface {
                    anchors.right: parent.right
                    visible: !root.sliced
                    width: Theme.sp(34); height: parent.height
                    role: Theme.faceOf("button", autoMouse.containsMouse)
                    radius: Theme.radii.small
                    activeFocusOnTab: true
                    Accessible.role: Accessible.Button; Accessible.name: "Reset zoom point"
                    Accessible.onPressAction: root.resetFocus()
                    Keys.onSpacePressed: root.resetFocus()
                    InkText { anchors.centerIn: parent; text: "auto"; ink: "textDim"; font.pixelSize: Theme.fs(10) }
                    MouseArea { id: autoMouse; anchors.fill: parent; hoverEnabled: true; onClicked: root.resetFocus() }
                }
            }
            Surface {
                id: preview
                objectName: "imagePlacementPreview"
                width: parent.width; height: Theme.ctl(72)
                role: "input"; borderRole: "border"; borderWidth: 1
                clip: true
                readonly property real imageLeft: (width - picture.paintedWidth) / 2
                readonly property real imageTop: (height - picture.paintedHeight) / 2
                readonly property var cutsX: root.cutPair(root.picker ? root.picker.optionOf("sliceLeft") : 0,
                    root.picker ? root.picker.optionOf("sliceRight") : 0, picture.sourceWidth)
                readonly property var cutsY: root.cutPair(root.picker ? root.picker.optionOf("sliceTop") : 0,
                    root.picker ? root.picker.optionOf("sliceBottom") : 0, picture.sourceHeight)
                Image {
                    id: picture
                    anchors.fill: parent
                    fillMode: Image.PreserveAspectFit
                    readonly property string wanted: root.picker ? root.picker.stSrc : ""
                    onWantedChanged: request()
                    Component.onCompleted: request()
                    function request() {
                        source = ""
                        asynchronous = !/\.(svgz?|pdf)(\?|#|$)/i.test(wanted)
                        source = wanted
                    }
                    readonly property real sourceWidth: Math.round(implicitWidth)
                    readonly property real sourceHeight: Math.round(implicitHeight)
                }
                Item {
                    visible: !root.sliced && picture.status === Image.Ready
                    x: preview.imageLeft + root.focusX * picture.paintedWidth
                    y: preview.imageTop + root.focusY * picture.paintedHeight
                    Rectangle { x: -Theme.ctl(6); y: x; width: Theme.ctl(12); height: width; radius: width / 2
                                color: "transparent"; border.color: "black"; border.width: 1 }
                    Rectangle { x: -Theme.ctl(5); y: x; width: Theme.ctl(10); height: width; radius: width / 2
                                color: "transparent"; border.color: "white"; border.width: 2 }
                }
                Repeater {
                    model: root.sliced && picture.status === Image.Ready ? 4 : 0
                    Rectangle {
                        required property int index
                        readonly property bool vertical: index < 2
                        readonly property real fraction: vertical
                            ? (index === 0 ? preview.cutsX[0] : picture.sourceWidth - preview.cutsX[1]) / picture.sourceWidth
                            : (index === 2 ? preview.cutsY[0] : picture.sourceHeight - preview.cutsY[1]) / picture.sourceHeight
                        x: preview.imageLeft + (vertical ? fraction * picture.paintedWidth : 0)
                        y: preview.imageTop + (vertical ? 0 : fraction * picture.paintedHeight)
                        width: vertical ? Theme.ctl(2) : picture.paintedWidth
                        height: vertical ? picture.paintedHeight : Theme.ctl(2)
                        color: "white"; border.color: "#303030"; border.width: 0.5
                    }
                }
                MouseArea {
                    objectName: "imageFocusPick"
                    anchors.fill: parent
                    enabled: !root.sliced && picture.status === Image.Ready
                    function place(mouse) {
                        root.pick((mouse.x - preview.imageLeft) / Math.max(1, picture.paintedWidth),
                                  (mouse.y - preview.imageTop) / Math.max(1, picture.paintedHeight))
                    }
                    onPressed: mouse => place(mouse)
                    onPositionChanged: mouse => { if (pressed) place(mouse) }
                }
            }
        }
    }
    Grid {
        width: parent.width
        visible: root.sliced
        columns: 2; spacing: Theme.gap(6)
        Repeater {
            model: ["Left", "Right", "Top", "Bottom"]
            Item {
                required property string modelData
                readonly property string key: "slice" + modelData
                width: (root.width - Theme.gap(6)) / 2; height: Theme.ctl(26)
                InkText { anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
                          text: parent.modelData.toLowerCase(); ink: "textDim"; font.pixelSize: Theme.fs(11) }
                InputField {
                    textInput: input
                    anchors.right: parent.right
                    width: parent.width - Theme.sp(45); height: parent.height
                    radius: Theme.radii.small
                    TextInput {
                        id: input
                        objectName: "imageCut_" + parent.parent.modelData
                        anchors.fill: parent; anchors.margins: Theme.gap(4)
                        verticalAlignment: TextInput.AlignVCenter
                        color: Theme.text; selectionColor: Theme.accent; selectedTextColor: Theme.textOnAccent
                        font.family: Theme.fontFamily; font.pixelSize: Theme.fs(11)
                        selectByMouse: true
                        validator: IntValidator { bottom: 0; top: 255 }
                        Accessible.name: parent.parent.modelData + " slice"
                        onTextEdited: if (acceptableInput && root.picker) root.picker.setOption(parent.parent.key, Number(text))
                        onEditingFinished: text = String(root.picker ? root.picker.optionOf(parent.parent.key) : 8)
                        Binding { target: input; property: "text"; when: !input.activeFocus
                                  value: String(root.picker ? root.picker.optionOf(input.parent.parent.key) : 8) }
                    }
                }
            }
        }
    }
    DriveChoices {
        label: "driven by"; key: "by"
        values: [""].concat(Theme.driveSources); labels: ["none"].concat(Theme.driveSources)
        at: root.drive ? Theme.driveSources.indexOf(root.drive.by) + 1 : 0
    }
    DriveChoices {
        visible: root.drive !== null
        label: "effect"; key: "effect"
        values: Theme.driveEffects; labels: ["turn", "round", "across", "move", "frames", "cells"]
        at: root.drive ? Theme.driveEffects.indexOf(root.drive.effect) : 0
    }
    DriveChoices {
        visible: root.drive !== null && root.drive.effect === "across"
        label: "direction"; key: "direction"
        values: Theme.driveDirections
        at: root.drive ? Theme.driveDirections.indexOf(root.drive.direction) : 0
    }
    DriveChoices {
        visible: root.drive !== null && root.drive.effect === "frames"
        label: "axis"; key: "axis"
        values: ["auto", "across", "down"]
        at: root.drive ? Math.max(0, ["auto", "across", "down"].indexOf(root.drive.axis || "auto")) : 0
    }
    DriveSlider {
        visible: root.drive !== null && (root.drive.effect === "frames" || root.drive.effect === "cells")
        label: "frames"; key: "frames"
        from: 1; to: 256; step: 1
        value: root.drive ? root.drive.frames : 2
    }
    Repeater {
        model: ["from", "to"]
        DriveSlider {
            required property string modelData
            readonly property string fx: root.drive ? root.drive.effect : ""
            visible: root.drive !== null
            label: modelData; key: modelData
            value: root.drive ? root.drive[modelData] : 0
            from: fx === "turn" || fx === "round" ? -360 : fx === "move" ? -1 : 0
            to: fx === "turn" || fx === "round" ? 360 : fx === "frames" ? Math.max(1, root.drive.frames - 1) : 1
            step: fx === "turn" || fx === "round" || fx === "frames" ? 1 : 0.01
            unit: fx === "turn" || fx === "round" ? "°" : ""
        }
    }
    DriveSlider {
        visible: root.drive !== null && root.drive.by === "time"
        label: "rate"; key: "rate"
        from: -4; to: 4; step: 0.05; unit: "/s"
        value: root.drive ? root.drive.rate : 1
    }
    Row {
        width: parent.width
        visible: root.drive !== null && root.drive.effect !== "frames" && root.drive.effect !== "cells"
        spacing: Theme.gap(3)
        InkText { width: root.labelW; height: Theme.ctl(23); verticalAlignment: Text.AlignVCenter
                  text: "steps"; ink: "textDim"; font.pixelSize: Theme.fs(11) }
        InputField {
            textInput: stepsIn
            width: Theme.ctl(52); height: Theme.ctl(23)
            radius: Theme.radii.small
            TextInput {
                id: stepsIn
                objectName: "drive_steps"
                anchors.fill: parent; anchors.margins: Theme.gap(4)
                verticalAlignment: TextInput.AlignVCenter
                color: Theme.text; selectionColor: Theme.accent; selectedTextColor: Theme.textOnAccent
                font.family: Theme.fontFamily; font.pixelSize: Theme.fs(11)
                selectByMouse: true
                validator: RegularExpressionValidator { regularExpression: /^$|^([1-9][0-9]?|1[0-9][0-9]|2[0-4][0-9]|25[0-6])$/ }
                Accessible.name: "steps"
                readonly property string held: root.drive && root.drive.steps > 0 ? String(root.drive.steps) : ""
                onTextEdited: if (acceptableInput) root.setDrive("steps", text.length ? Number(text) : null)
                onEditingFinished: text = held
                Binding { target: stepsIn; property: "text"; when: !stepsIn.activeFocus; value: stepsIn.held }
            }
        }
    }
}

import QtQuick
import Melo 1.0

Item {
    id: root

    property string text: ""
    property font font
    property color color: "#ffffff"
    property int horizontalAlignment: Text.AlignLeft
    property int wrapMode: Text.NoWrap
    property int maximumLineCount: 1
    property int elide: Text.ElideNone
    property real lineHeight: 1.0
    property int lineHeightMode: Text.ProportionalHeight
    property string blend: ""
    property int textStyle: Text.Normal
    property color textStyleColor: "transparent"

    readonly property bool blending: blend.length > 0

    implicitWidth: measure.implicitWidth
    implicitHeight: measure.implicitHeight

    Text {
        id: measure
        anchors.fill: parent
        visible: !root.blending
        text: root.text
        textFormat: Text.PlainText
        font: root.font
        color: root.color
        horizontalAlignment: root.horizontalAlignment
        wrapMode: root.wrapMode
        maximumLineCount: root.maximumLineCount
        elide: root.elide
        lineHeight: root.lineHeight
        lineHeightMode: root.lineHeightMode
        style: root.textStyle
        styleColor: root.textStyleColor
    }

    Item {
        width: 0
        height: 0
        clip: true
        visible: root.blending
        Text {
            id: mask
            width: root.width
            height: root.height
            text: root.text
            textFormat: Text.PlainText
            font: root.font
            color: "#ffffff"
            horizontalAlignment: root.horizontalAlignment
            wrapMode: root.wrapMode
            maximumLineCount: root.maximumLineCount
            elide: root.elide
            lineHeight: root.lineHeight
            lineHeightMode: root.lineHeightMode
            layer.enabled: root.blending
        }
    }

    BlendRect {
        anchors.fill: parent
        visible: root.blending
        source: root.blending ? mask : null
        mode: root.blending ? root.blend : "normal"
        color: root.color
        maskOnly: true
    }
}

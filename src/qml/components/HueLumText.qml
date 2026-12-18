import QtQuick

Item {
    id: root

    property Item backdrop
    property string text: ""
    property font font
    property int horizontalAlignment: Text.AlignLeft
    property int verticalAlignment: Text.AlignTop
    property real lineHeight: 1.0
    property int lineHeightMode: Text.ProportionalHeight
    property int wrapMode: Text.NoWrap
    property int maximumLineCount: 1
    property int elide: Text.ElideNone

    property real hue: 0
    property real lum: 0
    property real sat: 0

    implicitWidth: glyphs.implicitWidth
    implicitHeight: glyphs.implicitHeight

    Item {
        width: 0; height: 0; clip: true
        Text {
            id: glyphs
            width: root.width
            height: root.height
            text: root.text
            textFormat: Text.PlainText
            font: root.font
            color: "#ffffff"
            horizontalAlignment: root.horizontalAlignment
            verticalAlignment: root.verticalAlignment
            lineHeight: root.lineHeight
            lineHeightMode: root.lineHeightMode
            wrapMode: root.wrapMode
            maximumLineCount: root.maximumLineCount
            elide: root.elide
            layer.enabled: true
        }
    }

    HueLum {
        anchors.fill: parent
        backdrop: root.backdrop
        mask: glyphs
        hue: root.hue
        lum: root.lum
        sat: root.sat
    }
}

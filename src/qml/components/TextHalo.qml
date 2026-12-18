import QtQuick

Halo {
    id: th
    property Item label: null
    property bool inside: false
    x: label && !inside ? label.x : 0
    y: label && !inside ? label.y : 0
    width: label ? label.width : 0
    height: label ? label.height : 0
    unit: label ? label.font.pixelSize * 0.06 : 1
    shape: label ? words : null
    Component {
        id: words
        Text {
            text: th.label.text
            textFormat: Text.PlainText
            font: th.label.font
            horizontalAlignment: th.label.horizontalAlignment
            verticalAlignment: th.label.verticalAlignment
            wrapMode: th.label.wrapMode
            elide: th.label.elide
            maximumLineCount: th.label.maximumLineCount
            lineHeight: th.label.lineHeight
            lineHeightMode: th.label.lineHeightMode
            color: parent.tint
        }
    }
}

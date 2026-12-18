import QtQuick

Item {
    id: sec
    property alias model: cv.model
    property alias delegate: cv.delegate
    property real cardWidth: 160
    property real cardHeight: 160
    property real spacing: 0
    property real viewTop: 0
    property real viewHeight: 0

    readonly property int cols: Math.max(1, Math.floor((width + spacing + 0.001) / (cardWidth + spacing)))
    readonly property int rows: Math.ceil(cv.count / cols)
    readonly property bool shown: viewHeight > 0 && width > 0
    height: rows > 0 ? rows * cardHeight + (rows - 1) * spacing : 0

    GridView {
        id: cv
        interactive: false
        width: (sec.shown ? sec.cols : 1) * cellWidth + 0.5
        cellWidth: sec.cardWidth + sec.spacing
        cellHeight: sec.cardHeight + sec.spacing
        height: sec.shown ? Math.min(sec.height, sec.viewHeight) : 0
        y: Math.max(0, Math.min(sec.height - height, sec.viewTop))
        function hold() { if (contentY !== y + originY) contentY = y + originY }
        onYChanged: hold()
        onOriginYChanged: hold()
        onContentYChanged: hold()
        Component.onCompleted: hold()
        reuseItems: true
        cacheBuffer: sec.shown ? 400 : 0
    }
}

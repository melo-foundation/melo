import QtQuick
import QtQuick.Window

Repeater {
    id: re
    required property Window window
    property real grip: 6
    property bool active: true
    signal starting()

    model: re.active ? [Qt.LeftEdge, Qt.RightEdge, Qt.TopEdge, Qt.BottomEdge,
                        Qt.LeftEdge | Qt.TopEdge, Qt.RightEdge | Qt.TopEdge,
                        Qt.LeftEdge | Qt.BottomEdge, Qt.RightEdge | Qt.BottomEdge] : []
    MouseArea {
        required property int modelData
        readonly property bool l: (modelData & Qt.LeftEdge) !== 0
        readonly property bool r: (modelData & Qt.RightEdge) !== 0
        readonly property bool t: (modelData & Qt.TopEdge) !== 0
        readonly property bool b: (modelData & Qt.BottomEdge) !== 0
        readonly property real corner: 14
        x: l ? 0 : r ? re.window.width - width : corner
        y: t ? 0 : b ? re.window.height - height : corner
        width: (l || r) ? ((t || b) ? corner : re.grip) : re.window.width - 2 * corner
        height: (t || b) ? ((l || r) ? corner : re.grip) : re.window.height - 2 * corner
        z: (l || r) && (t || b) ? 2001 : 2000
        cursorShape: (l && t) || (r && b) ? Qt.SizeFDiagCursor
                   : (r && t) || (l && b) ? Qt.SizeBDiagCursor
                   : (l || r) ? Qt.SizeHorCursor : Qt.SizeVerCursor
        onPressed: {
            re.starting()
            if (typeof WindowCtl !== "undefined") WindowCtl.startSystemResize(re.window, modelData, re.window)
            else re.window.startSystemResize(modelData)
        }
    }
}

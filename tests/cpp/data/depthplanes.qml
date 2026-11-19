import QtQuick
import Melo 1.0
import "../../../src/qml/components/bgcontrols.js" as Bg
import "../../../src/qml/components/appearance/pick.js" as Pick

// Main.qml's planes at their places, with one stand-in for each sibling they
// sit between, and a background moved into the plane its depth picks.
Item {
    id: root
    width: 400; height: 300
    property string depth: "onPanels"
    property bool pickThrough: false
    property int clicks: 0

    Item {
        id: ground
        anchors.fill: parent
        Rectangle { objectName: "ground"; anchors.fill: parent; color: "#202020" }
        DepthPlane { id: planeUnderAll; objectName: "planeUnderAll"; depth: "underAll" }
    }
    Column {
        id: mainColumn
        objectName: "mainColumn"
        y: 10
        width: parent.width
        height: 230
        clip: true
        Rectangle {
            objectName: "title"; width: parent.width; height: 30; color: "#303030"
            Text { objectName: "titleText"; text: "melo"; anchors.centerIn: parent }
        }
        Rectangle { objectName: "tabs"; width: parent.width; height: 20; color: "#383838" }
        Item {
            id: mainBody
            objectName: "mainBody"
            x: 4
            width: parent.width - 8
            height: 180
            Rectangle { objectName: "page"; anchors.fill: parent; color: "#404040" }
            DepthPlane { id: planeUnderPage; objectName: "planeUnderPage"; depth: "underPage" }
            DepthPlane { id: planeOverPage; objectName: "planeOverPage"; depth: "overPage"; z: 5 }
            Rectangle { objectName: "card"; x: 10; y: 10; width: 100; height: 100; color: "#505050" }
            Rectangle { objectName: "queue"; z: 10; x: 250; width: 142; height: 180; color: "#606060" }
        }
    }
    DepthPlane { id: planeOverPanels; objectName: "planeOverPanels"; depth: "overPanels"; z: 5 }
    Rectangle {
        objectName: "bar"
        z: 10
        y: 240; width: parent.width; height: 60; color: "#707070"
        Rectangle {
            objectName: "barButton"
            x: 20; y: 10; width: 40; height: 40; color: "#808080"
            MouseArea { anchors.fill: parent; onClicked: root.clicks++ }
        }
    }
    DepthPlane { id: planeOverBar; objectName: "planeOverBar"; depth: "overBar"; z: 13 }
    Rectangle { objectName: "frame"; z: 930; anchors.fill: parent; color: "transparent"; border.width: 4 }
    DepthPlane { id: planeOverFrame; objectName: "planeOverFrame"; depth: "overFrame"; z: 935 }
    Rectangle { objectName: "badge"; z: 9000; x: 360; y: 0; width: 40; height: 30 }
    DepthPlane { id: planeTop; objectName: "planeTop"; depth: "top"; z: 9999 }

    function plane(d) {
        return ({ underAll: planeUnderAll, overPage: planeOverPage, overPanels: planeOverPanels,
                  overBar: planeOverBar, overFrame: planeOverFrame, top: planeTop })[Bg.mainPlane(d)]
    }
    Rectangle {
        id: bg
        objectName: "bg"
        readonly property bool pickThrough: root.pickThrough
        parent: root.plane(root.depth)
        anchors.fill: parent
        color: "#40ff0000"
    }

    // what is under a point, topmost first
    function stackAt(x, y) {
        return Pick.itemsAt(root, x, y, []).map(i => i.objectName).filter(n => n.length > 0)
    }
    function depthOf(cfg) { return Bg.depthOf(cfg) }
}

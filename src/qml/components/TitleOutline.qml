import QtQuick
import ".."

Item {
    id: to
    property real frL: 0
    property real frT: 0
    property real frR: 0
    property real bandH: 0
    property real ruleH: 0
    visible: Theme.headerGrid && bandH > 0
    readonly property color ink: Theme.titleOutline
    Rectangle { width: parent.width; height: to.frT; color: to.ink }
    Rectangle { y: to.frT; width: to.frL; height: to.bandH + to.ruleH; color: to.ink }
    Rectangle { x: parent.width - to.frR; y: to.frT; width: to.frR; height: to.bandH + to.ruleH; color: to.ink }
    Rectangle { visible: to.ruleH > 0; y: to.frT + to.bandH; width: parent.width; height: to.ruleH; color: to.ink }
}

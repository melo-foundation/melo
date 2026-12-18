import QtQuick
import QtQuick.Window
import ".."

Item {
    id: gp
    readonly property Item ground: Theme.groundOf(gp.Window.window)
    property int groundOrder: 1
    property bool asDrawn: false
    readonly property bool shown: visible && opacity > 0.01 && width > 0 && height > 0
    layer.enabled: !asDrawn && shown && ground !== null && ground.layer.enabled
    onShownChanged: shown ? Theme.addGroundPicture(gp) : Theme.dropGroundPicture(gp)
    Component.onCompleted: if (shown) Theme.addGroundPicture(gp)
    Component.onDestruction: Theme.dropGroundPicture(gp)
}

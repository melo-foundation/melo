import QtQuick
import QtQuick.Window
import ".."

// Holds a picture drawn over its window's ground (the page panel, the video, the
// art). Readers of that ground sample it with this in it (GroundPictures), read from
// this item's layer, which is on while the ground is a layer. A reader inside it
// reads the ground without the pictures (HueLum), never the copy that holds itself.
Item {
    id: gp
    readonly property Item ground: Theme.groundOf(gp.Window.window)
    // Where it is copied among the pictures: lower first, whatever order they show in
    property int groundOrder: 1
    // Copied as drawn, not drawn from a layer: a blend mode in a layer blends with
    // the layer's empty texture instead of what is on screen
    property bool asDrawn: false
    // Registered on visibility alone: the ground's layer follows its readers, and a
    // reader's source follows the register, so tying the two would be a binding loop.
    readonly property bool shown: visible && opacity > 0.01 && width > 0 && height > 0
    layer.enabled: !asDrawn && shown && ground !== null && ground.layer.enabled
    onShownChanged: shown ? Theme.addGroundPicture(gp) : Theme.dropGroundPicture(gp)
    Component.onCompleted: if (shown) Theme.addGroundPicture(gp)
    Component.onDestruction: Theme.dropGroundPicture(gp)
}

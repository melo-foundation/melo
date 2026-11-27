import QtQuick
import QtQuick.Window
import ".."

// A window's tool key: the push button's face, frame and press, with one of the theme's
// glyphs for its word, drawn as the title and bar keys draw theirs (the theme's glyph
// style, at the glyph size, on the device pixel grid's centre, in the button's ink).
// Off, it is faint and takes no press.
PushButton {
    id: key
    property string glyph
    // a short name, in the theme's tooltip after the hover delay
    property string tip
    property bool on: true
    signal go()
    enabled: on
    opacity: enabled ? 1 : 0.4
    radius: Theme.radii.small
    implicitWidth: Theme.btnH
    label: ""
    onClicked: key.go()
    onHoveredChanged: if (tip.length) {
        if (hovered) Tip.later(key, () => Tip.show(key.tip, key, key.Window.window))
        else { Tip.cancel(key); Tip.hide(key) }
    }
    onHeldChanged: if (tip.length && held) { Tip.cancel(key); Tip.hide(key) }
    Icon {
        objectName: "keyGlyph"
        readonly property real dpr: key.Window.window ? key.Window.window.devicePixelRatio : 1
        // halves round down, as anchors do, so scale 1 lands where anchors put it
        x: Math.ceil((key.width - width) / 2 * dpr - 0.5) / dpr + key.shift
        y: Math.ceil((key.height - height) / 2 * dpr - 0.5) / dpr + key.shift
        name: key.glyph
        size: Theme.glyph(14)
        ink: key.ink
    }
}

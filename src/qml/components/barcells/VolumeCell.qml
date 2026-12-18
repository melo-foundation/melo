import QtQuick
import ".."
import "../.."

MSlider {
    required property var host
    parts: "volume"
    implicitWidth: Theme.ctl(90); implicitHeight: 20
    from: 0; to: 1; value: PlayerState.volume
    onLiveChanged: if (dragging) Player.setVolume(live)
    onCommitted: (v) => Player.setVolume(v)
}

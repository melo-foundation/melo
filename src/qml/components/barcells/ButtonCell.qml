import QtQuick
import "../barstyles"
import "../.."

// One button: melo's own, or a plugin's.
BarGroup {
    required property var host
    bar: host.bar
    explicitIds: [String(host.doc.id || "").split("#")[0]]
    size: Theme.ctl(Theme.sizePx(host.doc.size) || 22)
    // on an edge column the cell is wider than the button: the button in its middle
    leftPadding: host.edgeW > 0 ? Math.max(0, Math.round((host.width - size) / 2)) : 0
}

import QtQuick
import "../barstyles"
import "../.."

// One button: melo's own, or a plugin's.
BarGroup {
    required property var host
    bar: host.bar
    explicitIds: [String(host.doc.id || "").split("#")[0]]
    size: Theme.ctl(Theme.sizePx(host.doc.size) || 22)
}

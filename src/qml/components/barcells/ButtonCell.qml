import QtQuick
import "../barstyles"
import "../.."

BarGroup {
    required property var host
    bar: host.bar
    explicitIds: [String(host.doc.id || "").split("#")[0]]
    size: Theme.ctl(Theme.sizePx(host.doc.size) || 22)
    leftPadding: host.edgeW > 0 ? Math.max(0, Math.round((host.width - size) / 2)) : 0
}

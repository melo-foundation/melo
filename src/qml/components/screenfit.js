.pragma library

function fit(ctl, host, x, y, w, h, flipX, flipY) {
    if (Qt.platform.pluginName === "wayland" || !ctl || !host) return { x: x, y: y }
    const a = ctl.availableGeometry(host)
    if (!(a.width > 0 && a.height > 0)) return { x: x, y: y }
    const right = a.x + a.width, bottom = a.y + a.height
    if (x + w > right) x = flipX !== undefined && flipX - w >= a.x ? flipX - w : right - w
    if (y + h > bottom) y = flipY !== undefined && flipY - h >= a.y ? flipY - h : bottom - h
    return { x: Math.max(a.x, x), y: Math.max(a.y, y) }
}

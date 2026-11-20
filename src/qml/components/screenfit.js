.pragma library

// A popup window's place on the screen. Wayland's compositor keeps a popup on
// screen itself; X11 puts it exactly where it is asked, so there a popup that
// would cross the work area's edge opens on the other side of its anchor
// (QMenu's rule), then is held inside the work area.
//   ctl: WindowCtl; host: the window it opens from; x, y, w, h: the asked
//   global rect; flipX, flipY: the coordinate its far edge moves to when it
//   does not fit (the pointer, or the anchor's other edge); undefined clamps.
function fit(ctl, host, x, y, w, h, flipX, flipY) {
    if (Qt.platform.pluginName === "wayland" || !ctl || !host) return { x: x, y: y }
    const a = ctl.availableGeometry(host)
    if (!(a.width > 0 && a.height > 0)) return { x: x, y: y }
    const right = a.x + a.width, bottom = a.y + a.height
    if (x + w > right) x = flipX !== undefined && flipX - w >= a.x ? flipX - w : right - w
    if (y + h > bottom) y = flipY !== undefined && flipY - h >= a.y ? flipY - h : bottom - h
    return { x: Math.max(a.x, x), y: Math.max(a.y, y) }
}

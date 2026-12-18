.pragma library

function plan(get, canPlace) {
    const l = get("layout", null)
    const s = l && typeof l === "object" ? l : ({})
    const mini = s.mini === true
    const windows = []
    for (const kind of ["queue", "vis", "video"]) {
        const p = get("window." + kind, null)
        if (p && p.open === true && (p.detached === true || !canPlace)) windows.push(kind)
    }
    return {
        mini: mini,
        maximized: !mini && s.maximized === true,
        miniAt: mini && typeof s.miniX === "number" && typeof s.miniY === "number" ? { x: s.miniX, y: s.miniY } : null,
        popup: mini && canPlace && (s.popup === "queue" || s.popup === "vis") ? s.popup : "",
        windows: windows
    }
}

function popupOf(miniVisWanted, showPanel, queueDetached) {
    if (miniVisWanted) return "vis"
    return showPanel && !queueDetached ? "queue" : ""
}

function record(st) {
    if (!st.recording || st.toggling) return null
    const f = { mini: st.miniPlayer }
    if (st.miniPlayer) f.popup = st.popup
    else if (st.visibility === "windowed" || st.visibility === "maximized") f.maximized = st.visibility === "maximized"
    return f
}

function onScreen(x, y, w, h, screens) {
    const cx = x + w / 2, cy = y + h / 2
    for (const s of screens) {
        if (cx >= s.x && cx < s.x + s.width && cy >= s.y && cy < s.y + s.height)
            return { x: Math.max(s.x, Math.min(x, s.x + s.width - w)), y: Math.max(s.y, Math.min(y, s.y + s.height - h)) }
    }
    return null
}

function mostOn(x, y, w, h, screens) {
    let best = -1, area = 0
    for (let i = 0; i < screens.length; ++i) {
        const s = screens[i]
        const ow = Math.min(x + w, s.x + s.width) - Math.max(x, s.x)
        const oh = Math.min(y + h, s.y + s.height) - Math.max(y, s.y)
        if (ow > 0 && oh > 0 && ow * oh > area) { area = ow * oh; best = i }
    }
    return best
}

function clampInto(x, y, w, h, s) {
    return { x: Math.max(s.x, Math.min(x, s.x + s.width - w)), y: Math.max(s.y, Math.min(y, s.y + s.height - h)) }
}

function mainStart(maximized, place, x11, kwin) {
    const byKwin = maximized && !!place && !x11 && kwin
    return { preplace: x11 ? place : null, maximizeNow: maximized && !byKwin, maximizeByKwin: byKwin }
}

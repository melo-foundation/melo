// Where a picked thing is painted, in an overlay's coordinates: the rect form
// of mapToItem (it maps through scale and transform), a text's painted run
// rather than its box, and every clipping ancestor cut off. Pure, so a test
// can hand it any item and overlay.
.pragma library

function isText(item) {
    return item.contentWidth !== undefined && item.contentHeight !== undefined
        && item.horizontalAlignment !== undefined && item.text !== undefined
        && item.leftPadding !== undefined
}
// a ScrollText: an Item whose label is its first Text child
function scrollLabel(item) {
    if (item.overflow === undefined || item.contentW === undefined) return null
    const kids = item.children || []
    for (let i = 0; i < kids.length; ++i) if (isText(kids[i])) return kids[i]
    return null
}
// the painted run of a Text in its own coordinates
function textRun(t) {
    const lp = t.leftPadding || 0, rp = t.rightPadding || 0, tp = t.topPadding || 0, bp = t.bottomPadding || 0
    const availW = Math.max(0, t.width - lp - rp), availH = Math.max(0, t.height - tp - bp)
    const cw = Math.min(t.contentWidth, availW), ch = Math.min(t.contentHeight, availH)
    const ha = t.effectiveHorizontalAlignment !== undefined ? t.effectiveHorizontalAlignment : t.horizontalAlignment
    // Text.AlignRight 2, AlignHCenter 4; AlignBottom 64, AlignVCenter 128
    const fx = ha === 2 ? 1 : ha === 4 ? 0.5 : 0
    const va = t.verticalAlignment
    const fy = va === 64 ? 1 : va === 128 ? 0.5 : 0
    return { x: lp + (availW - cw) * fx, y: tp + (availH - ch) * fy, w: cw, h: ch }
}
function intersect(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y)
    const r = Math.min(a.x + a.width, b.x + b.width), btm = Math.min(a.y + a.height, b.y + b.height)
    return Qt.rect(x, y, Math.max(0, r - x), Math.max(0, btm - y))
}
function mapped(item, ov, x, y, w, h) {
    const r = item.mapToItem(ov, x, y, w, h)
    return Qt.rect(r.x, r.y, r.width, r.height)
}
function rectOf(item, ov) {
    if (!item || !ov) return Qt.rect(0, 0, 0, 0)
    let r
    const label = scrollLabel(item)
    if (label) {
        const run = textRun(label)
        r = intersect(mapped(label, ov, run.x, run.y, run.w, run.h), mapped(item, ov, 0, 0, item.width, item.height))
    } else if (isText(item)) {
        const run = textRun(item)
        r = mapped(item, ov, run.x, run.y, run.w, run.h)
    } else r = mapped(item, ov, 0, 0, item.width, item.height)
    for (let a = item.parent; a; a = a.parent)
        if (a.clip) r = intersect(r, mapped(a, ov, 0, 0, a.width, a.height))
    return intersect(r, Qt.rect(0, 0, ov.width, ov.height))
}

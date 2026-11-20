pragma Singleton
import QtQuick

// Theme preview images: the PNG of a theme as saved, shipped or baked, or ""
// (a miss, which the tile shows as a sketch). A theme without its current
// image is baked, that one only.
QtObject {
    readonly property int gen: typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.generation : 0
    function image(themeId, dpr, w, h) {
        const dep = gen
        if (typeof PreviewStore === "undefined" || !PreviewStore || !themeId) return ""
        if (!PreviewStore.has(PreviewStore.key(themeId, dpr, w, h)) && bakes()) PreviewBaker.bakeAll([themeId], dpr, w, h, true)
        return PreviewStore.urlFor(themeId, dpr, w, h)
    }
    function key(themeId, dpr, w, h) {
        return typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.key(themeId, dpr, w, h) : ""
    }
    // baked off screen when the baker runs here; else the live tile is grabbed
    function bakes() { return typeof PreviewBaker !== "undefined" && PreviewBaker !== null && PreviewBaker.available }
    function request(themeId, dpr, w, h) { if (bakes()) PreviewBaker.bake(themeId, dpr, w, h) }
    function commitGrab(themeId, key) {
        return typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.commit(themeId, key) : false
    }
    function stagingPath(key) { return typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.stagingPath(key) : "" }
}

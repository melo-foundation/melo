pragma Singleton
import QtQuick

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
    function bakes() { return typeof PreviewBaker !== "undefined" && PreviewBaker !== null && PreviewBaker.available }
    function request(themeId, dpr, w, h) { if (bakes()) PreviewBaker.bake(themeId, dpr, w, h) }
    function commitGrab(themeId, key) {
        return typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.commit(themeId, key) : false
    }
    function stagingPath(key) { return typeof PreviewStore !== "undefined" && PreviewStore ? PreviewStore.stagingPath(key) : "" }
}

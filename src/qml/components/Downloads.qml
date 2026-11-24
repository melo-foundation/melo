pragma Singleton
import QtQuick
import "downloads.js" as D

// Every download's state, from the backend's download/state notes and
// library/downloads: what each place a track shows reads for its mark.
Item {
    id: dl
    property var st: D.empty()

    // "" | "active" | "video" | "audio"
    function mark(id) { return D.mark(dl.st, id) }
    // the start of a meta line: an invisible mark while its download runs
    function prefix(id) { return D.prefix(dl.st, id) }
    // the menu's delete entries for a downloaded track (downloads.js)
    function deleteEntries(id) { return D.deleteEntries(dl.st, id, dl.remove) }
    function remove(kind, id) {
        if (typeof sidecar === "undefined" || !sidecar.ready) return
        sidecar.rpc(kind === "video" ? "library/removeVideoDownload" : "library/removeAudioDownload", { videoId: id }, () => {})
    }
    function refresh() {
        if (typeof sidecar === "undefined" || !sidecar.ready) return
        sidecar.rpc("library/downloads", {}, (r) => { if (r && r.ok && r.result) dl.st = D.withSnapshot(r.result) })
    }

    Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onReadyChanged() { dl.refresh() }
        function onNotified(method, params) {
            if (method === "download/state") dl.st = D.withState(dl.st, params)
            // a download deleted, a track removed: what is downloaded is read again
            else if (method === "library/changed") refreshLater.restart()
            else if (method === "library/delta" && D.deltaTouches(dl.st, params)) refreshLater.restart()
        }
    }
    Timer { id: refreshLater; interval: 150; onTriggered: dl.refresh() }
    Component.onCompleted: refresh()
}

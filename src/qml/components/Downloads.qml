pragma Singleton
import QtQuick
import "downloads.js" as D

Item {
    id: dl
    property var st: D.empty()
    property var checking: ({})
    property var backend: typeof sidecar !== "undefined" ? sidecar : null

    function mark(id) { return D.mark(dl.st, id) }
    function prefix(id) { return D.prefix(dl.st, id, dl.checking) }
    function noteChecking(n) { dl.checking = D.withChecking(dl.checking, n) }
    function deleteEntries(id) { return D.deleteEntries(dl.st, id, dl.remove) }
    function remove(kind, id) {
        if (!dl.backend || !dl.backend.ready) return
        dl.backend.rpc(kind === "video" ? "library/removeVideoDownload" : "library/removeAudioDownload", { videoId: id }, () => {})
    }
    function refresh() {
        if (!dl.backend || !dl.backend.ready) return
        dl.backend.rpc("library/downloads", {}, (r) => { if (r && r.ok && r.result) dl.st = D.withSnapshot(r.result) })
    }

    Connections {
        target: dl.backend
        function onReadyChanged() { dl.checking = ({}); dl.refresh() }
        function onNotified(method, params) {
            if (method === "download/state") dl.st = D.withState(dl.st, params)
            else if (method === "library/checking") dl.noteChecking(params)
            else if (method === "library/changed") refreshLater.restart()
            else if (method === "library/delta") {
                dl.checking = D.withoutRemoved(dl.checking, params)
                if (D.deltaTouches(dl.st, params)) refreshLater.restart()
            }
        }
    }
    Timer { id: refreshLater; interval: 150; onTriggered: dl.refresh() }
    Component.onCompleted: refresh()
}

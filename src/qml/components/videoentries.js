.pragma library

function entries(id, info, lib, pick, canDownloadVideo) {
    const out = []
    if (canDownloadVideo !== false && !String(id).startsWith("local-")) {
        if (!info.downloaded && !info.downloading) out.push({ label: "Download video", act: () => lib.downloadVideo(id) })
    }
    out.push(info.linked ? { label: "Remove video", act: () => lib.clearLocalVideo(id) }
                         : { label: "Add video…", act: () => pick(id) })
    return out
}

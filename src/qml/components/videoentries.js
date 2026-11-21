.pragma library

// A library track's video entries, in menu order: [{ label, act }]. `lib` is
// Library; `pick` opens the file dialog for an id.
function entries(id, info, lib, pick) {
    const out = []
    if (!String(id).startsWith("local-")) {
        // its delete entry is Downloads.deleteEntries
        if (!info.downloaded && !info.downloading) out.push({ label: "Download video", act: () => lib.downloadVideo(id) })
    }
    out.push(info.linked ? { label: "Remove video", act: () => lib.clearLocalVideo(id) }
                         : { label: "Add video…", act: () => pick(id) })
    return out
}

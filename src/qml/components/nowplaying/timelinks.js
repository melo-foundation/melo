.pragma library

// A description as StyledText: markup escaped, lines kept, and each timestamp (m:ss, h:mm:ss)
// inside the track a "t:<seconds>" link. A duration of 0 (not known yet) links every one.
function linkTimes(text, duration) {
    const esc = String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    // a time stands alone: no digit, colon or dot against either end
    const out = esc.replace(/(^|[^\d:.])((?:(\d{1,2}):)?(\d{1,2}):(\d{2}))(?![\d:])/g, (m, pre, t, h, mm, ss) => {
        const hours = h === undefined ? 0 : Number(h)
        if (Number(ss) > 59 || (h !== undefined && Number(mm) > 59)) return m
        const s = hours * 3600 + Number(mm) * 60 + Number(ss)
        if (duration > 0 && s > duration) return m
        return pre + '<a href="t:' + s + '">' + t + '</a>'
    })
    return out.replace(/\r?\n/g, "<br>")
}

// a link's seconds, or -1 when it is not a timestamp
function seconds(link) {
    const m = /^t:(\d+)$/.exec(String(link))
    return m ? Number(m[1]) : -1
}

.pragma library

function linkTimes(text, duration) {
    const esc = String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    const out = esc.replace(/(^|[^\d:.])((?:(\d{1,2}):)?(\d{1,2}):(\d{2}))(?![\d:])/g, (m, pre, t, h, mm, ss) => {
        const hours = h === undefined ? 0 : Number(h)
        if (Number(ss) > 59 || (h !== undefined && Number(mm) > 59)) return m
        const s = hours * 3600 + Number(mm) * 60 + Number(ss)
        if (duration > 0 && s > duration) return m
        return pre + '<a href="t:' + s + '">' + t + '</a>'
    })
    return out.replace(/\r?\n/g, "<br>")
}

function seconds(link) {
    const m = /^t:(\d+)$/.exec(String(link))
    return m ? Number(m[1]) : -1
}

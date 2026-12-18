.pragma library

function onClose(pick, busy) {
    if (!busy) return "close"
    return pick === "background" || pick === "stop" ? pick : "ask"
}

function closeText(scanning, downloadingAll) {
    return scanning && downloadingAll ? "Your library scan and Download all are still running"
         : scanning ? "Your library scan is still running" : "Download all is still running"
}

function answer(button, keep) {
    if (button !== "ok" && button !== "alt") return { act: "cancel", keep: "" }
    const act = button === "ok" ? "background" : "stop"
    return { act: act, keep: keep ? act : "" }
}

function unfinishedAsks(u) {
    const asks = []
    if (u && u.scan) asks.push({ job: "scan", text: "Your library scan didn't finish" })
    if (u && u.downloadAll) asks.push({ job: "downloadAll", text: "Download all didn't finish" })
    return asks
}

function onStart(pick) {
    return pick === "resume" || pick === "forget" ? pick : "ask"
}

function resumeAnswer(ok, keep) {
    if (ok) return { act: "resume", keep: keep ? "resume" : "" }
    return keep ? { act: "forget", keep: "forget" } : { act: "", keep: "" }
}

function offer(u, pick, ask, send, keep, later) {
    const asks = unfinishedAsks(u)
    let how = onStart(pick)
    const step = (i) => {
        if (i >= asks.length) return
        if (how !== "ask") { send(how, asks[i].job); step(i + 1); return }
        ask(asks[i].text, (ok, checked) => {
            const a = resumeAnswer(ok, checked)
            if (a.keep) { keep(a.keep); how = a.keep }
            if (a.act) send(a.act, asks[i].job)
            later(() => step(i + 1))
        })
    }
    step(0)
}

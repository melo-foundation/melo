.pragma library
.import "accounts.js" as Accounts
.import "errortext.js" as ErrorText

function actionsFor(cause, choices, reason, stale, nightly, source, sourceName, legacy, signedIn) {
    if (cause === "") return []
    if ((cause === "guestWall" || cause === "ageRestricted") && legacy !== false && choices && choices.length > 1)
        return choices.map((b) => "browser:" + b).concat(["skip"])
    const t = ErrorText.play(cause, reason, stale, nightly, source, sourceName, legacy, signedIn)
    const out = [t.fix]
    if (t.fix !== "retry" && t.retry) out.push("retry")
    if (t.fix !== "skip") out.push("skip")
    if (t.report) out.push("report")
    return out
}

function messageFor(cause, reason, stale, source, sourceName) {
    return ErrorText.play(cause, reason, stale, false, source, sourceName).text
}

function labelFor(action, busy) {
    if (action.indexOf("browser:") === 0) return Accounts.browserLabel(action.slice(8))
    switch (action) {
    case "browser": return busy ? "Checking…" : "Use browser account"
    case "signin": return busy ? "Signing in…" : "Sign in"
    case "update": return "Use yt-dlp nightly"
    case "setup": return "Set up"
    case "edit": return "Edit plugin"
    case "retry": return "Try again"
    case "skip": return "Skip"
    case "report": return "Report…"
    }
    return action
}

.pragma library

function title(info) { return info ? info.name + "  " + info.version : "" }

function button(info) {
    if (!info) return "Install"
    if (info.grows) return "Update"
    return ({ install: "Install", update: "Update", reinstall: "Reinstall", older: "Install older" })[info.action] || "Install"
}
function cancel(info) { return info && info.grows ? "Not now" : "Cancel" }

function rows(info) {
    if (!info) return []
    const out = [{ label: "Author", value: info.author || "" },
                 { label: "From", value: "File" },
                 { label: "Signed", value: "No" }]
    if (info.installed) out.push({ label: "Installed", value: info.installed })
    return out
}

function warnings(info) {
    if (!info) return []
    return (info.grows ? info.newWarnings : info.warnings) || []
}

function fileName(p) { return p ? p.id + "-" + p.version + ".meloplugin" : "" }

function isPluginFile(uri) { return /\.meloplugin$/i.test(String(uri || "")) }

function localPath(uri) {
    const s = String(uri || "")
    return s.startsWith("file://") ? decodeURIComponent(s.substring(7)).replace(/^\/([A-Za-z]:)/, "$1") : s
}

function rollBackShown(p) {
    return !!p && p.backup === true && (p.state === "error" || p.state === "crashed")
}

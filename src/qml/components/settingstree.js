.pragma library

var SECTIONS = [
    { key: "general", label: "General", glyph: "settings",
      groups: ["Playback", "Windows", "Desktop", "Downloads", "Connection", "Memory"] },
    { key: "sources", label: "Sources", glyph: "source",
      groups: ["Services", "Home", "Lookup", "Same song", "Names and tags", "Video", "Plays"] },
    { key: "audio", label: "Audio", glyph: "eq", groups: ["Output", "Sound"] },
    { key: "personalization", label: "Personalization", glyph: "channel", groups: ["Account", "YouTube"] },
    { key: "appearance", label: "Appearance", glyph: "swatches", groups: ["Theme", "Background", "Styles", "Size", "Window"] },
    { key: "shortcuts", label: "Shortcuts", glyph: "keyboard", groups: ["Playback", "Windows", "Editor"] },
    { key: "plugins", label: "Plugins", glyph: "plugin", groups: [] }
]
function section(key) { for (var i = 0; i < SECTIONS.length; ++i) if (SECTIONS[i].key === key) return SECTIONS[i]; return null }
function label(key) { var s = section(key); return s ? s.label : key }
function at(key) { for (var i = 0; i < SECTIONS.length; ++i) if (SECTIONS[i].key === key) return i; return SECTIONS.length }

var PLAYBACK = ["playPause", "rewind", "forward", "nextTrack", "prevTrack", "prevTrackAlt", "like", "dislike", "shuffle",
                "deleteTrack", "addToLibrary", "download", "copyLink", "subscribe"]
function shortcutArea(id) { return PLAYBACK.indexOf(id) >= 0 ? "Playback" : "Windows" }

function rows(openSection, plugins) {
    var out = []
    for (var i = 0; i < SECTIONS.length; ++i) {
        var s = SECTIONS[i], open = s.key === openSection
        var kids = s.key === "plugins" ? (plugins || []) : s.groups
        out.push({ kind: "section", section: s.key, group: "", plugin: "", label: s.label, glyph: s.glyph,
                   open: open, parent: kids.length > 0 })
        if (!open) continue
        for (var j = 0; j < kids.length; ++j)
            out.push(s.key === "plugins"
                     ? { kind: "plugin", section: s.key, group: "", plugin: String(kids[j].id), label: String(kids[j].name) }
                     : { kind: "group", section: s.key, group: kids[j], plugin: "", label: kids[j] })
    }
    return out
}

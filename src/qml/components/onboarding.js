.pragma library

const MOODS = ["Focus", "Chill", "Gym", "Sleep", "Party", "Study"]

function moodSuggestions(profiles) {
    const taken = (profiles || []).map((p) => String(p).toLowerCase())
    return MOODS.filter((m) => taken.indexOf(m.toLowerCase()) < 0).slice(0, 3)
}

function crossfadeLabel(seconds) {
    return seconds === 0 ? "Off" : seconds.toFixed(1) + "s"
}

const LOOK_ORDER = ["modern", "hifi", "gel"]

function lookThemes(themes) {
    const rank = (t) => { const i = LOOK_ORDER.indexOf(String(t.id)); return i < 0 ? LOOK_ORDER.length : i }
    return (themes || []).filter((t) => t.builtIn)
        .sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)))
}

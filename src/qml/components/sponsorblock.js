.pragma library

// SponsorBlock categories, in Settings order, by SponsorBlock's names
var CATEGORIES = [
    { key: "music_offtopic", label: "Non-music",            on: true },
    { key: "sponsor",        label: "Sponsor",              on: true },
    { key: "selfpromo",      label: "Self-promotion",       on: true },
    { key: "interaction",    label: "Interaction reminder", on: true },
    { key: "intro",          label: "Intro",                on: true },
    { key: "outro",          label: "Outro",                on: true },
    { key: "preview",        label: "Preview",              on: true },
    { key: "hook",           label: "Hook",                 on: true },
    { key: "filler",         label: "Filler",               on: false }
]

// ui key holding the categories that skip; absent means each category's `on`
var SKIP_KEY = "sponsorBlockSkip"
var ENABLED_KEY = "sponsorBlock"
var DEFAULT_ON = false

function defaultSkip() {
    var out = []
    for (var i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].on) out.push(CATEGORIES[i].key)
    return out
}

// a stored list arrives as a QVariantList sequence, which is not an Array
function skipList(stored) {
    if (!stored || typeof stored === "string" || typeof stored.length !== "number") return defaultSkip()
    var out = []
    for (var i = 0; i < stored.length; i++) out.push(String(stored[i]))
    return out
}

// the closed list's value: All, None, the one name, or "N of 9"
function summary(list) {
    var on = CATEGORIES.filter(function (c) { return list.indexOf(c.key) >= 0 })
    if (on.length === CATEGORIES.length) return "All"
    if (on.length === 0) return "None"
    if (on.length === 1) return on[0].label
    return on.length + " of " + CATEGORIES.length
}

// the list with `key` switched on or off, in Settings order
function toggled(list, key, on) {
    var out = []
    for (var i = 0; i < CATEGORIES.length; i++) {
        var k = CATEGORIES[i].key
        if (k === key ? on : list.indexOf(k) >= 0) out.push(k)
    }
    return out
}

// Where to seek from `pos`, or -1, over the merged ranges inside the track
// (PlaybackCoordinator's sponsorRanges). A range skips when playback runs into it,
// never when a scrub lands inside it. prev: the last tick, START at a track's
// start, LATE when the ranges arrive mid-play with no scrub yet.
var START = -1
var LATE = -2
var TICK_SLACK = 1.5   // seconds of position a tick may run ahead of the clock
var END_MARGIN = 0.5   // the last half second of a range is not worth a seek
function skipTarget(rs, pos, prev, elapsed, duration) {
    if (prev >= 0 && pos < prev) prev = START   // a restart or a loop
    for (var i = 0; i < rs.length; i++) {
        var r = rs[i]
        if (pos < r.start || pos >= r.end - END_MARGIN) continue
        var ranIn = prev === LATE ? true
                  : prev < 0 ? pos - r.start <= TICK_SLACK
                  : prev < r.start && pos - prev <= Math.max(0, elapsed) + TICK_SLACK
        if (!ranIn) continue
        return duration > 0 ? Math.min(r.end, duration) : r.end
    }
    return -1
}

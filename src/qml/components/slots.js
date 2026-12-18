.pragma library

var LABELS = {
    playerBar:  "Player bar",
    titleBar:   "Title bar",
    searchBar:  "Search bar",
    tabBar:     "Tabs",
    queuePanel: "Queue panel",
    home:       "Home",
    library:    "Library",
    search:     "Search",
    visualizer: "Visualizer",
    background: "Background",
    eq:         "Equaliser",
}

function label(id) { return LABELS[id] || id }

function rows(entries, names, hiddenId) {
    var out = []
    if (!entries) return out
    for (var i = 0; i < entries.length; i++) {
        var e = entries[i]
        var offers = e.offers || []
        var bound = e.bound || ""
        if (!offers.length && bound === "") continue
        var options = [{ value: "", label: "melo" }]
        for (var j = 0; j < offers.length; j++)
            options.push({ value: offers[j], label: (names && names[offers[j]]) || offers[j] })
        if (bound !== "" && bound !== hiddenId && offers.indexOf(bound) < 0)
            options.push({ value: bound, label: ((names && names[bound]) || bound) + " (unavailable)" })
        options.push({ value: hiddenId, label: "Hidden" })
        out.push({ id: e.id, label: label(e.id), bound: bound, options: options })
    }
    return out
}

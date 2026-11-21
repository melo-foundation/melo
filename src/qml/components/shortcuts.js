// Shortcut plumbing: ui.shortcuts stores bindings in DOM key-code form
// ("ctrl+shift+KeyL"). toQt() converts to QKeySequence strings for QML Shortcut; fromKeyEvent()
// encodes a recorded QML key event back into DOM format.
.pragma library

var DEFAULTS = {
    toggleSearch: "ctrl+KeyF",
    back: "alt+ArrowLeft",
    playPause: "Space",
    rewind: "ArrowLeft",
    forward: "ArrowRight",
    nextTrack: "KeyN",
    prevTrack: "KeyP",
    prevTrackAlt: "Backspace",
    deleteTrack: "shift+Delete",
    addToLibrary: "KeyL",
    // gesture-bound by default (double-click); no key unless the user records one
    toggleCompact: "",
    toggleMaximize: "",
    // The chrome buttons are commands so a plugin can take them over
    // (InterceptMap.offer() lives in the command switch).
    toggleQueue: "KeyQ",
    toggleEq: "",
    toggleVisualizer: "",
    openSettings: "",
    togglePin: "",
    toggleClickThrough: "ctrl+shift+KeyG",
    toggleQueueWindow: "ctrl+shift+KeyQ",
    toggleVisualizerWindow: "ctrl+shift+KeyW",
    toggleVideoWindow: "ctrl+shift+KeyE",
    // the bar's buttons and the page's refresh: no key unless the user records one
    like: "",
    dislike: "",
    shuffle: "",
    lyrics: "",
    download: "",
    copyLink: "",
    subscribe: "",
    refresh: "",
    // the layout editor's own, live only while arranging; a player key may share one
    editWrap: "shift+KeyA",
    editUnwrap: "shift+alt+KeyA",
    editRemove: "Delete",
    editRemoveAlt: "Backspace",
    editUndo: "ctrl+KeyZ",
    editRedo: "ctrl+shift+KeyZ",
    editInto: "Enter",
    editOut: "shift+Enter",
    editCancel: "Escape",
    editLeft: "ArrowLeft",
    editRight: "ArrowRight",
    editUp: "ArrowUp",
    editDown: "ArrowDown",
    editNext: "Tab",
    editPrev: "shift+Tab",
}

var ORDER = ["toggleSearch", "back", "playPause", "rewind", "forward", "nextTrack",
             "prevTrack", "prevTrackAlt", "deleteTrack", "addToLibrary",
             "toggleCompact", "toggleMaximize",
             "toggleQueue", "toggleEq", "toggleVisualizer",
             "openSettings", "togglePin", "toggleClickThrough", "toggleQueueWindow",
             "toggleVisualizerWindow", "toggleVideoWindow",
             "like", "dislike", "shuffle", "lyrics", "download", "copyLink",
             "subscribe", "refresh"]

var EDITOR_ORDER = ["editWrap", "editUnwrap", "editRemove", "editRemoveAlt", "editUndo", "editRedo",
                    "editInto", "editOut", "editCancel", "editLeft", "editRight", "editUp", "editDown",
                    "editNext", "editPrev"]
function isEditor(id) { return EDITOR_ORDER.indexOf(id) >= 0 }

var LABELS = {
    toggleSearch: "Toggle search",
    back: "Back",
    playPause: "Play / Pause",
    rewind: "Rewind 5s",
    forward: "Forward 5s",
    nextTrack: "Next track",
    prevTrack: "Previous track",
    prevTrackAlt: "Previous track (alt)",
    deleteTrack: "Delete library track",
    addToLibrary: "Add to library",
    toggleCompact: "Mini player",
    toggleMaximize: "Maximize / restore",
    toggleQueue: "Queue panel",
    toggleEq: "Equalizer",
    toggleVisualizer: "Visualizer",
    openSettings: "Settings",
    togglePin: "Always on top",
    toggleClickThrough: "Click through",
    toggleQueueWindow: "Queue window",
    toggleVisualizerWindow: "Visualizer window",
    toggleVideoWindow: "Video window",
    like: "Like",
    dislike: "Dislike",
    shuffle: "Shuffle",
    lyrics: "Lyrics",
    download: "Download",
    copyLink: "Copy link",
    subscribe: "Subscribe",
    refresh: "Refresh",
    editWrap: "Wrap",
    editUnwrap: "Unwrap",
    editRemove: "Remove",
    editRemoveAlt: "Remove (alt)",
    editUndo: "Undo",
    editRedo: "Redo",
    editInto: "Pick first item",
    editOut: "Pick stack",
    editCancel: "Cancel drag",
    editLeft: "Move left",
    editRight: "Move right",
    editUp: "Move up",
    editDown: "Move down",
    editNext: "Pick next",
    editPrev: "Pick previous",
}

// shortcut id -> the bar button it presses
var BAR_BUTTONS = {
    like: "like", dislike: "dislike", shuffle: "shuffle", lyrics: "lyrics",
    download: "download", copyLink: "link", subscribe: "subscribe",
}

// Stored for a key the user cleared, so the default does not come back
var NONE = "none"

function merged(saved) {
    const out = {}
    for (const k in DEFAULTS) {
        const v = saved && saved[k]
        out[k] = v === NONE ? "" : (v ? v : DEFAULTS[k])
    }
    if (saved)
        for (const k in saved)
            if (!(k in DEFAULTS) && saved[k] && saved[k] !== NONE) out[k] = saved[k]
    return out
}

// The stored map after binding `seq` to `action`: a key held by another command
// of the same set (the player's, the layout editor's) moves here and leaves
// that command empty. `seq` "" clears the action.
function rebind(saved, current, action, seq) {
    const out = {}
    for (const k in saved) out[k] = saved[k]
    if (seq)
        for (const k in current)
            if (k !== action && current[k] === seq && isEditor(k) === isEditor(action))
                out[k] = k in DEFAULTS ? NONE : ""
    if (!seq) out[action] = action in DEFAULTS ? NONE : ""
    else out[action] = seq
    for (const k in out) if (out[k] === "") delete out[k]
    return out
}

function codeToQtKey(code) {
    if (code.indexOf("Key") === 0) return code.slice(3)
    if (code.indexOf("Digit") === 0) return code.slice(5)
    const map = {
        ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down",
        BracketLeft: "[", BracketRight: "]", Space: "Space", Backspace: "Backspace",
        Delete: "Del", Enter: "Return", Escape: "Esc", Tab: "Tab",
        Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/",
        Semicolon: ";", Quote: "'", Backquote: "`", Backslash: "\\",
    }
    return map[code] || code
}

// "ctrl+shift+KeyL" -> "Ctrl+Shift+L"
function toQt(seq) {
    if (!seq) return ""
    const parts = seq.split("+")
    const out = []
    for (const p of parts) {
        if (p === "ctrl") out.push("Ctrl")
        else if (p === "shift") out.push("Shift")
        else if (p === "alt") out.push("Alt")
        else if (p === "meta") out.push("Meta")
        else out.push(codeToQtKey(p))
    }
    return out.join("+")
}

// display formatting
function format(seq) {
    if (!seq) return ""
    return seq.split("+").map((p) => {
        if (p === "ctrl") return "Ctrl"
        if (p === "shift") return "Shift"
        if (p === "alt") return "Alt"
        if (p === "meta") return "Meta"
        if (p.indexOf("Key") === 0) return p.slice(3)
        if (p.indexOf("Digit") === 0) return p.slice(5)
        if (p === "ArrowLeft") return "←"
        if (p === "ArrowRight") return "→"
        if (p === "ArrowUp") return "↑"
        if (p === "ArrowDown") return "↓"
        return p
    }).join(" + ")
}

// QML Keys event -> DOM-format string; null for bare modifiers/unknown keys
function fromKeyEvent(event) {
    let k = event.key
    if (k === Qt.Key_Control || k === Qt.Key_Shift || k === Qt.Key_Alt
        || k === Qt.Key_Meta) return null

    // Qt reports the SHIFTED symbol as the key (Shift+1 = Key_Exclam,
    // Shift+[ = Key_BraceLeft) — and depending on platform the Shift
    // modifier flag may or may not accompany it. Normalize back to the
    // physical key UNCONDITIONALLY; a shifted symbol implies shift.
    let symbolShift = false
    {
        const shifted = {}
        shifted[Qt.Key_Exclam] = Qt.Key_1; shifted[Qt.Key_At] = Qt.Key_2
        shifted[Qt.Key_NumberSign] = Qt.Key_3; shifted[Qt.Key_Dollar] = Qt.Key_4
        shifted[Qt.Key_Percent] = Qt.Key_5; shifted[Qt.Key_AsciiCircum] = Qt.Key_6
        shifted[Qt.Key_Ampersand] = Qt.Key_7; shifted[Qt.Key_Asterisk] = Qt.Key_8
        shifted[Qt.Key_ParenLeft] = Qt.Key_9; shifted[Qt.Key_ParenRight] = Qt.Key_0
        shifted[Qt.Key_BraceLeft] = Qt.Key_BracketLeft
        shifted[Qt.Key_BraceRight] = Qt.Key_BracketRight
        shifted[Qt.Key_Less] = Qt.Key_Comma; shifted[Qt.Key_Greater] = Qt.Key_Period
        shifted[Qt.Key_Question] = Qt.Key_Slash; shifted[Qt.Key_Colon] = Qt.Key_Semicolon
        shifted[Qt.Key_QuoteDbl] = Qt.Key_Apostrophe
        shifted[Qt.Key_AsciiTilde] = Qt.Key_QuoteLeft
        shifted[Qt.Key_Underscore] = Qt.Key_Minus; shifted[Qt.Key_Plus] = Qt.Key_Equal
        shifted[Qt.Key_Bar] = Qt.Key_Backslash
        if (shifted[k] !== undefined) { k = shifted[k]; symbolShift = true }
    }

    let code = null
    if (k >= Qt.Key_A && k <= Qt.Key_Z)
        code = "Key" + String.fromCharCode(65 + (k - Qt.Key_A))
    else if (k >= Qt.Key_0 && k <= Qt.Key_9)
        code = "Digit" + String.fromCharCode(48 + (k - Qt.Key_0))
    else {
        const map = {}
        map[Qt.Key_Left] = "ArrowLeft"; map[Qt.Key_Right] = "ArrowRight"
        map[Qt.Key_Up] = "ArrowUp"; map[Qt.Key_Down] = "ArrowDown"
        map[Qt.Key_Space] = "Space"; map[Qt.Key_Backspace] = "Backspace"
        map[Qt.Key_Delete] = "Delete"; map[Qt.Key_Return] = "Enter"
        map[Qt.Key_Enter] = "Enter"; map[Qt.Key_Tab] = "Tab"; map[Qt.Key_Backtab] = "Tab"
        map[Qt.Key_BracketLeft] = "BracketLeft"; map[Qt.Key_BracketRight] = "BracketRight"
        map[Qt.Key_Minus] = "Minus"; map[Qt.Key_Equal] = "Equal"
        map[Qt.Key_Comma] = "Comma"; map[Qt.Key_Period] = "Period"
        map[Qt.Key_Slash] = "Slash"; map[Qt.Key_Semicolon] = "Semicolon"
        map[Qt.Key_Apostrophe] = "Quote"; map[Qt.Key_QuoteLeft] = "Backquote"
        map[Qt.Key_Backslash] = "Backslash"
        code = map[k] || null
    }
    if (!code) return null

    const mods = []
    if (event.modifiers & Qt.ControlModifier) mods.push("ctrl")
    if ((event.modifiers & Qt.ShiftModifier) || symbolShift) mods.push("shift")
    if (event.modifiers & Qt.AltModifier) mods.push("alt")
    if (event.modifiers & Qt.MetaModifier) mods.push("meta")
    return mods.concat([code]).join("+")
}

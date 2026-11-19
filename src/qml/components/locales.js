// Locale picker presentation. The list comes from the sidecar (src/locales.ts)
// via settings/locales, the table localePref() validates against. Entries are
// { code, english, native }; search matches all three.
.pragma library

// "" is a real choice, not a missing value: follow whatever the OS reports.
function options(list) {
    var out = [{ value: "", label: "System", sub: "follow the OS locale" }];
    for (var i = 0; i < (list || []).length; i++) {
        var l = list[i];
        out.push({
            value: l.code,
            label: l.native === l.english ? l.english : l.native + " — " + l.english,
            sub: l.code
        });
    }
    return out;
}

// every word of the needle somewhere in the label, value, sub or keys
function filter(opts, needle) {
    var words = (needle || "").trim().toLowerCase().split(/\s+/).filter(function (w) { return w.length > 0; });
    if (!words.length) return opts;
    var out = [];
    for (var i = 0; i < opts.length; i++) {
        var o = opts[i];
        var hay = (o.label + " " + o.value + " " + (o.sub || "") + " " + (o.keys || "")).toLowerCase();
        var all = true;
        for (var j = 0; j < words.length && all; j++) all = hay.indexOf(words[j]) !== -1;
        if (all) out.push(o);
    }
    return out;
}

/** Regions arrive as { code, name }; "" follows the OS. */
function regionOptions(list) {
    var out = [{ value: "", label: "System", sub: "follow the OS region" }];
    for (var i = 0; i < (list || []).length; i++) {
        out.push({ value: list[i].code, label: list[i].name, sub: list[i].code });
    }
    return out;
}

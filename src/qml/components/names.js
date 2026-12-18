.pragma library

const ENTRY_LABELS = { app: "Translated", latin: "Latin", original: "Native" }

function entryLabel(id) { return ENTRY_LABELS[id] || id }

function moved(order, from, to) {
    const out = order.slice()
    out.splice(to, 0, out.splice(from, 1)[0])
    return out
}

function title(t) { return t ? String(t.shownTitle || t.title || "") : "" }
function artist(t) { return t ? String(t.shownArtist || t.channel || "") : "" }
function album(t) { return t ? String(t.shownAlbum || (typeof t.album === "string" ? t.album : "")) : "" }

function playerTrack(t) {
    if (!t) return null
    if (!t.shownTitle && !t.shownArtist) return t
    const out = Object.assign({}, t)
    out.shownTitle = String(t.shownTitle || "")
    out.shownArtist = String(t.shownArtist || "")
    return out
}

function lookup(t) {
    return { artist: t ? String(t.channel || "") : "", title: t ? String(t.title || "") : "" }
}

const SMALL_KANA = { "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "ゎ": "わ",
                     "ァ": "ア", "ィ": "イ", "ゥ": "ウ", "ェ": "エ", "ォ": "オ", "ヮ": "ワ", "ヵ": "カ", "ヶ": "ケ" }
const VU = { "ア": "バ", "イ": "ビ", "ウ": "ブ", "エ": "ベ", "オ": "ボ" }
const LETTER_FOLD = { "ø": "o", "ł": "l", "đ": "d", "ß": "ss", "æ": "ae", "œ": "oe", "ς": "σ" }
const MARKS = /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670]/g
const PUNCT = /[!"%&()*,\-./:;?@\[\\\]_{}\u00a1\u00a7\u00ab\u00b6\u00b7\u00bb\u00bf\u2010-\u2027\u2030-\u2043\u2045-\u2051\u2053-\u205e\u3001-\u3003\u3008-\u3011\u3014-\u301f\u3030\u303d\u30fb\s\u00a0\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g
const WORDISH = /[^\s'#]/

function fold(text) {
    let s = String(text || "")
    if (/^[\x00-\x7f]*$/.test(s)) s = s.toLowerCase()
    else {
        s = s.normalize("NFKC").toLowerCase().normalize("NFD").replace(MARKS, "").normalize("NFC")
            .replace(/[øłđßæœς]/g, (c) => LETTER_FOLD[c]).replace(/[\u2018\u2019\u02bc]/g, "'")
            .replace(/ゔ/g, "ヴ").replace(/ヴ([ァィゥェォ])/g, (m, v) => VU[SMALL_KANA[v]]).replace(/ヴ/g, "ブ")
            .replace(/[ぁぃぅぇぉゎァィゥェォヮヵヶ]/g, (c) => SMALL_KANA[c])
            .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    }
    s = s.replace(PUNCT, " ")
    s = s.replace(/['#]+/g, (m, at, all) => WORDISH.test(all.charAt(at - 1) || " ") || WORDISH.test(all.charAt(at + m.length) || " ") ? m : " ")
    return s.replace(/ +/g, " ").trim()
}

function shownPresses() { return { held: ({}), pressed: ({}) } }

function takeShown(reg, changes, apply) {
    const now = []
    for (let i = 0; i < (changes ? changes.length : 0); i++) {
        const c = changes[i]
        if (!c || !c.id || (reg.held[c.id] && !c.again)) continue
        if (reg.pressed[c.id]) reg.held[c.id] = c
        else now.push(c)
    }
    if (now.length) apply(now)
}

function rowPress(reg, id, down, apply) {
    if (!id) return
    if (down) { reg.pressed[id] = true; return }
    delete reg.pressed[id]
    const c = reg.held[id]
    delete reg.held[id]
    if (c) apply([c])
}

function showIn(model, changes, idRole) {
    if (!changes || !changes.length) return
    const at = {}
    for (let i = 0; i < model.count; i++) {
        const r = model.get(i)
        if (r.placeholder === true || !r[idRole]) continue
        (at[r[idRole]] || (at[r[idRole]] = [])).push(i)
    }
    for (let j = 0; j < changes.length; j++) {
        const c = changes[j], rows = c && at[c.id]
        if (!rows) continue
        for (let k = 0; k < rows.length; k++) {
            if (!c.again && (model.get(rows[k]).shownTitle || model.get(rows[k]).shownArtist)) continue
            model.setProperty(rows[k], "shownTitle", c.shownTitle || "")
            model.setProperty(rows[k], "shownArtist", c.shownArtist || "")
        }
    }
}

function showInItems(items, changes, idField) {
    const by = {}
    for (let j = 0; j < changes.length; j++) if (changes[j] && changes[j].id) by[changes[j].id] = changes[j]
    const out = []
    for (let i = 0; i < items.length; i++) {
        const it = items[i], c = it && by[it[idField]]
        if (!c || (!c.again && (it.shownTitle || it.shownArtist))) continue
        const next = Object.assign({}, it, { shownTitle: c.shownTitle || "", shownArtist: c.shownArtist || "" })
        items[i] = next
        out.push({ at: i, was: it, item: next })
    }
    return out
}

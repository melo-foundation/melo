import QtQuick
import QtTest
import "../../src/qml/components/appearance/themeprefs.js" as Prefs

// The shelf: the worn theme, then the favourites, then the recently worn,
// each once, only themes that exist; both live in the settings, and the old
// pins are read as favourites.
Item {
    QtObject {
        id: fake
        property var store: ({})
        function uiGet(k, d) { return store[k] !== undefined ? store[k] : d }
        function uiSet(k, v) { const s = Object.assign({}, store); s[k] = v; store = s }
    }
    readonly property var themes: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }, { id: "d", name: "D" }]
    TestCase {
        name: "ThemePrefs"
        function init() { fake.store = ({}) }
        function test_shelf_order() {
            Prefs.wore(fake, "b"); Prefs.wore(fake, "c"); Prefs.wore(fake, "a")
            Prefs.toggleFavourite(fake, "d"); Prefs.toggleFavourite(fake, "b"); Prefs.toggleFavourite(fake, "gone")
            compare(Prefs.shelf(themes, "a", fake).map(t => t.id), ["a", "d", "b", "c"])
        }
        function test_favourite_toggles() {
            Prefs.toggleFavourite(fake, "c")
            compare(Prefs.favourites(fake), ["c"])
            verify(Prefs.isFavourite(fake, "c"))
            Prefs.toggleFavourite(fake, "c")
            compare(Prefs.favourites(fake), [])
        }
        function test_pins_become_favourites() {
            fake.uiSet("themePins", ["b", "c"])
            compare(Prefs.favourites(fake), ["b", "c"])
            Prefs.toggleFavourite(fake, "d")
            compare(fake.uiGet("themeFavourites", null), ["b", "c", "d"])
        }
        // the shelf topped up from the built-ins: a light, a see-through and a
        // square-cornered look first, never one already shown, the same every time
        readonly property var looks: [
            { id: "dark", builtIn: true, k: { l: 0.06, h: 0, s: 0, light: false, glass: false, square: false } },
            { id: "dark2", builtIn: true, k: { l: 0.08, h: 0, s: 0, light: false, glass: false, square: false } },
            { id: "light", builtIn: true, k: { l: 0.96, h: 0, s: 0, light: true, glass: false, square: false } },
            { id: "glass", builtIn: true, k: { l: 0.1, h: 210, s: 0.3, light: false, glass: true, square: false } },
            { id: "ninety", builtIn: true, k: { l: 0.75, h: 180, s: 0.2, light: true, glass: false, square: true } },
            { id: "forest", builtIn: true, k: { l: 0.12, h: 120, s: 0.5, light: false, glass: false, square: false } },
            { id: "rose", builtIn: true, k: { l: 0.14, h: 340, s: 0.5, light: false, glass: false, square: false } },
            { id: "mine", builtIn: false, k: { l: 0.5, h: 30, s: 0.9, light: false, glass: false, square: false } }
        ]
        function kinds() { const o = ({}); for (const t of looks) o[t.id] = t.k; return o }
        function test_fill_varies() {
            const got = Prefs.fill(looks, ["dark"], kinds(), 3).map(t => t.id)
            compare(got.length, 3)
            verify(got.indexOf("dark") < 0)
            verify(got.indexOf("mine") < 0)      // built-ins only
            const k = kinds()
            verify(got.some(id => k[id].light))
            verify(got.some(id => k[id].glass))
            verify(got.some(id => k[id].square))
            // the near twin of what is shown comes last, if at all
            verify(Prefs.fill(looks, ["dark"], kinds(), 5).map(t => t.id).indexOf("dark2") < 0)
        }
        function test_fill_is_deterministic_and_skips_shown() {
            const a = Prefs.fill(looks, ["light", "forest"], kinds(), 4).map(t => t.id)
            compare(Prefs.fill(looks, ["light", "forest"], kinds(), 4).map(t => t.id), a)
            verify(a.indexOf("light") < 0 && a.indexOf("forest") < 0)
            compare(new Set(a).size, a.length)
        }
        function test_fill_stops_at_what_there_is() {
            compare(Prefs.fill(looks, [], kinds(), 20).length, 7)
            compare(Prefs.fill(looks, ["dark"], kinds(), 0).length, 0)
        }
        function test_kind_of_resolved() {
            const k = Prefs.kindOf({ palette: { window: "#f5f5f5" }, settings: { cornerStyle: "rounded", windowRadius: 8 } })
            verify(k.light); verify(!k.glass); verify(!k.square)
            const g = Prefs.kindOf({ palette: { window: { layers: [{ colour: "#80102030" }] } }, settings: { cornerStyle: "squared" } })
            verify(!g.light); verify(g.glass); verify(g.square)
            verify(Prefs.kindOf({ palette: { window: "#0f0f0f" }, settings: { opacity: { window: 0.8 } } }).glass)
        }
        function test_recents_are_capped_and_unique() {
            for (let i = 0; i < 20; ++i) Prefs.wore(fake, "t" + i)
            Prefs.wore(fake, "t5")
            const r = Prefs.recents(fake)
            compare(r.length, Prefs.MAX_RECENTS)
            compare(r[0], "t5")
            compare(r.filter(x => x === "t5").length, 1)
        }
        function test_theme_ordering() {
            const ts = [{ id: "z", name: "Zebra", modified: 20 }, { id: "b", name: "Beta", modified: 10 },
                        { id: "a", name: "Alpha", modified: 10 }, { id: "old", name: "Old" }]
            compare(Prefs.sorted(ts, "name", []).map(t => t.id), ["a", "b", "old", "z"])
            compare(Prefs.sorted(ts, "newest", []).map(t => t.id), ["z", "a", "b", "old"])
            compare(Prefs.sorted(ts, "oldest", []).map(t => t.id), ["old", "a", "b", "z"])
            compare(Prefs.sorted(ts, "recent", ["b", "z"]).map(t => t.id), ["b", "z", "a", "old"])
        }
        // a pick on the shelf leaves every tile where it was; a new theme on it re-lays the row
        function test_steady_keeps_the_row_when_the_same_themes_show() {
            const t = (ids) => ids.map(id => ({ id: id, name: id.toUpperCase() }))
            const prev = t(["modern", "gel", "hifi"])
            compare(Prefs.steady(prev, t(["hifi", "modern", "gel"])).map(x => x.id), ["modern", "gel", "hifi"])
            compare(Prefs.steady(prev, t(["hifi", "modern", "paper"])).map(x => x.id), ["hifi", "modern", "paper"])
            compare(Prefs.steady(prev, t(["modern", "gel"])).map(x => x.id), ["modern", "gel"])
            compare(Prefs.steady([], t(["a"])).map(x => x.id), ["a"])
            verify(Prefs.steady(prev, t(["gel", "hifi", "modern"])) === prev)
            // a renamed theme takes its new name in its old place
            const renamed = Prefs.steady(prev, [{ id: "gel", name: "Gel 2" }, { id: "modern", name: "MODERN" }, { id: "hifi", name: "HIFI" }])
            compare(renamed.map(x => x.name), ["MODERN", "Gel 2", "HIFI"])
        }
    }
}

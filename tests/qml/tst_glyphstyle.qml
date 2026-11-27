import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/style/glyphsets.js" as GlyphSets

// glyphStyle: one style for every glyph, or one per group with the rest on `default`
TestCase {
    name: "GlyphStyle"
    function init() { Theme.held = true }
    function cleanup() { delete Theme.ts.glyphStyle; Theme.tsChanged(); Theme.held = false }
    function test_unset_is_the_built_ins() {
        delete Theme.ts.glyphStyle; Theme.tsChanged()
        compare(Theme.glyphTable.play, Theme.glyphDefaults.play)
        compare(Theme.glyphTable.search, Theme.glyphDefaults.search)
    }
    function test_one_style_for_every_glyph() {
        Theme.ts.glyphStyle = "solid"; Theme.tsChanged()
        compare(Theme.glyphTable.play, GlyphSets.sets.solid.play)
        compare(Theme.glyphTable.search, GlyphSets.sets.solid.search)
    }
    function test_a_style_per_group() {
        Theme.ts.glyphStyle = { "default": "heavy", "transport": "solid" }; Theme.tsChanged()
        for (const k of ["prev", "play", "pause", "next"]) compare(Theme.glyphTable[k], GlyphSets.sets.solid[k], k)
        compare(Theme.glyphTable.search, GlyphSets.sets.heavy.search)
        // a stroked built-in the heavy set leaves as it is: heavy strokes, square ends, mitred
        compare(Theme.glyphTable.download.cap, "square")
        compare(Theme.glyphTable.download.join, "miter")
        compare(Theme.glyphTable.download.sw, GlyphSets.heavySw)
        // a group without the default: the built-ins elsewhere
        Theme.ts.glyphStyle = { "bar": "solid" }; Theme.tsChanged()
        compare(Theme.glyphTable.queue, GlyphSets.sets.solid.queue)
        compare(Theme.glyphTable.search, Theme.glyphDefaults.search)
    }
}

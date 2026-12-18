import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/style/glyphsets.js" as GlyphSets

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
        compare(Theme.glyphTable.download.cap, "square")
        compare(Theme.glyphTable.download.join, "miter")
        compare(Theme.glyphTable.download.sw, GlyphSets.heavySw)
        Theme.ts.glyphStyle = { "bar": "solid" }; Theme.tsChanged()
        compare(Theme.glyphTable.queue, GlyphSets.sets.solid.queue)
        compare(Theme.glyphTable.search, Theme.glyphDefaults.search)
    }
}

import QtQuick
import QtTest
import "../../src/qml/components/sheen.js" as Sh

// The loading sheen leaves the item whole: at an edge the band keeps the colour it has there.
TestCase {
    name: "Sheen"

    function test_inside_the_band_is_unclamped() {
        compare(Sh.pos(0.5, -1), 0.25)
        compare(Sh.pos(0.5, 0), 0.5)
        compare(Sh.pos(0.5, 1), 0.75)
        compare(Sh.weight(0.5, 0), 1)
        compare(Sh.weight(0.5, -1), 0)
        compare(Sh.weight(0.5, 1), 0)
    }

    function test_leaving_the_right_edge_it_fades_rather_than_squeezes() {
        // peak past the edge: the edge shows what the band has there, not the full peak
        compare(Sh.pos(1.1, 0), 1)
        fuzzyCompare(Sh.weight(1.1, 0), 0.6, 1e-9)
        // the band's tail still reaches into the item
        fuzzyCompare(Sh.pos(1.1, -1), 0.85, 1e-9)
        compare(Sh.weight(1.1, -1), 0)
        // wholly past: nothing left at the edge
        compare(Sh.weight(1.3, 0), 0)
        // half way out: the edge carries part of the band, not the bare ground
        fuzzyCompare(Sh.weight(0.9, 1), 0.6, 1e-9)
    }

    function test_entering_from_the_left_is_the_mirror() {
        fuzzyCompare(Sh.weight(-0.1, 0), Sh.weight(1.1, 0), 1e-9)
        fuzzyCompare(Sh.weight(0.1, -1), Sh.weight(0.9, 1), 1e-9)
    }

    function test_mix() {
        const c = Sh.mix(Qt.rgba(0, 0, 0, 0), Qt.rgba(1, 1, 1, 1), 0.5)
        fuzzyCompare(c.a, 0.5, 0.01)
        fuzzyCompare(c.r, 0.5, 0.01)
    }
}

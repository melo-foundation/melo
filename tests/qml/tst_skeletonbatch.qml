import QtQuick
import QtTest
import "../../src/qml/components/skeletonmodel.js" as SkeletonModel

// A list filled from its source arrives in one insert, whatever its length: a playlist
// of 5,000 tracks is one rowsInserted, not 5,000 relayouts.
TestCase {
    name: "SkeletonBatch"
    ListModel { id: m }
    property int inserts: 0
    property int removes: 0
    Connections {
        target: m
        function onRowsInserted() { inserts++ }
        function onRowsRemoved() { removes++ }
    }
    function rows(n, tag) {
        const out = []
        for (let i = 0; i < n; i++) out.push({ id: tag + i, title: tag + " " + i })
        return out
    }
    function init() { m.clear(); inserts = 0; removes = 0 }

    function test_a_long_list_is_one_insert() {
        SkeletonModel.apply(m, rows(5000, "t"))
        compare(m.count, 5000)
        compare(inserts, 1)
        compare(m.get(4999).vid, "t4999")
    }

    function test_placeholders_are_filled_in_place_and_the_rest_removed_at_once() {
        SkeletonModel.seed(m, 12)
        inserts = 0
        SkeletonModel.apply(m, rows(5, "a"))
        compare(m.count, 5)
        compare(inserts, 0)
        compare(removes, 1)
        compare(m.get(0).vid, "a0")
        compare(m.get(4).placeholder, false)
        SkeletonModel.apply(m, rows(30, "b"))
        compare(m.count, 30)
        compare(inserts, 1)
        compare(m.get(29).vid, "b29")
    }
}

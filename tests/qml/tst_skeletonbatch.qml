import QtQuick
import QtTest
import "../../src/qml/components/skeletonmodel.js" as SkeletonModel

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

    function test_a_tile_track_carries_its_artists_as_a_list() {
        const row = SkeletonModel.toRow({ id: "v1", title: "T", album: "A", albumId: "MPRE1", year: 2020, artists: ["X", "Y"] })
        const t = SkeletonModel.tileTrack(row)
        compare(t.artists, ["X", "Y"])
        compare([t.album, t.albumId, t.year], ["A", "MPRE1", 2020])
        const ids = SkeletonModel.tileTrack(SkeletonModel.toRow({ id: "v2", album: "A", artists: ["X"], artistIds: ["UC1"] }))
        compare([ids.artists, ids.artistIds], [["X"], ["UC1"]])
        verify(SkeletonModel.tileTrack(SkeletonModel.toRow({ id: "v3", artists: ["X"] })).artists === undefined)
    }
}

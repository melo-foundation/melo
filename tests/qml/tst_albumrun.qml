import QtQuick
import QtTest
import "../../src/qml/components/albumrun.js" as AlbumRun

TestCase {
    name: "AlbumRun"

    function test_key_of_a_ytm_album() {
        compare(AlbumRun.albumKey("OLAK5uy_abc", { browseId: "MPREb_xyz", artist: "A" }), "ytm:OLAK5uy_abc")
        compare(AlbumRun.albumKey("", { browseId: "MPREb_xyz", playlistId: "OLAK5uy_abc" }), "ytm:OLAK5uy_abc")
        compare(AlbumRun.albumKey("", { browseId: "MPREb_xyz" }), "ytm:MPREb_xyz")
        compare(AlbumRun.albumKey(undefined, { browseId: "MPREb_xyz" }), "ytm:MPREb_xyz")
        const key = "ytm:OLAK5uy_abc"
        const rows = AlbumRun.tagged([{ id: "v1" }, { id: "v2", title: "T" }], key)
        compare(rows.length, 2)
        compare(rows[0].albumKey, key)
        compare(rows[1].albumKey, key)
        compare(rows[0].albumIndex, 0)
        compare(rows[1].albumIndex, 1)
        compare(rows[1].title, "T")
    }

    function test_a_saved_ytm_album_keeps_its_key() {
        compare(AlbumRun.albumKey("OLAK5uy_abc", null), AlbumRun.albumKey("OLAK5uy_abc", { browseId: "MPREb_xyz" }))
    }

    function test_key_of_a_library_album() {
        compare(AlbumRun.albumKey("album:Some Album", null), "")
        compare(AlbumRun.albumKey("album:Some Album", {}), "")
        const rows = AlbumRun.tagged([{ id: "v1", albumKey: "album:Some Album\nA", albumIndex: 1003 }], "")
        compare(rows[0].albumKey, "album:Some Album\nA")
        compare(rows[0].albumIndex, 1003)
    }

    function test_rows_are_numbered_by_their_place() {
        const rows = AlbumRun.tagged([{ id: "v1" }, { id: "v3" }], "ytm:K", [0, 2])
        compare(rows[0].albumIndex, 0)
        compare(rows[1].albumIndex, 2)
    }

    function test_no_key_for_a_playlist() {
        compare(AlbumRun.albumKey("PL123", null), "")
        compare(AlbumRun.albumKey("PL123", { artist: "A" }), "")
        compare(AlbumRun.albumKey("RDAMVM1", undefined), "")
        const rows = [{ id: "v1" }]
        const out = AlbumRun.tagged(rows, "")
        compare(out[0].albumKey, undefined)
        compare(out[0].albumIndex, undefined)
        AlbumRun.tagged(rows, "album:Some Album")
        compare(rows[0].albumKey, undefined)
    }
}

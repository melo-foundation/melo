import QtQuick
import QtTest
import "../../src/qml/components"

// Add to playlist lists every playlist, whatever the Library filter holds; its own field filters them.
Item {
    id: root
    width: 400; height: 300

    Window { id: host; width: 300; height: 200; visible: true }

    // Library.playlists is filtered by Library.filter; allPlaylists() is not
    QtObject {
        id: library
        property string filter: "road"
        readonly property var every: [{ playlistId: "p1", title: "Mine", trackCount: 3 },
                                      { playlistId: "p2", title: "Road Trip", trackCount: 1 }]
        readonly property var playlists: ({ count: 1, get: (i) => library.every[1] })
        function allPlaylists() { return every }
    }

    PlaylistFlyout { id: flyout; library: library }

    TestCase {
        name: "PlaylistFlyout"
        when: windowShown

        function cleanup() { flyout.close() }

        function test_the_library_filter_does_not_filter_it() {
            flyout.openAt(host, 10, 10, { id: "abc", title: "Song" }, false)
            compare(flyout.rows.map((r) => r.id), ["p1", "p2"])
        }

        function test_its_own_field_filters_it() {
            compare(flyout.rowsFor("min").map((r) => r.id), ["p1"])
        }
    }
}

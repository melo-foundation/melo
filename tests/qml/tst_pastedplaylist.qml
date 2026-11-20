import QtQuick
import QtTest
import "../../src/qml/views"
import "../../src/qml/components/searchmerge.js" as Merge

// A pasted playlist link: the sidecar's answer leads with the playlist, and
// clicking that row opens the playlist view; an album's row opens its album.
Item {
    id: rootItem
    width: 600; height: 400

    ListModel { id: m }
    SearchView { id: sv; anchors.fill: parent; model: m; layout: "list" }
    SignalSpy { id: opened; target: sv; signalName: "openPlaylist" }

    // yt/search for https://www.youtube.com/watch?v=JN8_4D-faLU&list=PLFHtY7cljv5DXfsogCl1g_hSVfdWQjo9K&pp=0gcJCWYDOCosWNin
    readonly property var answer: ({
        results: [{ id: "JN8_4D-faLU", title: "a video", channel: "Geekity", duration: 120, thumbnail: "" }],
        playlists: [{ playlistId: "PLFHtY7cljv5DXfsogCl1g_hSVfdWQjo9K", title: "meowsic", channel: "Geekity",
                      videoCount: 16, thumbnail: "", channelId: "UCdzqWs1G2W-RUv2-M1QweIQ" }] })

    function show(results, playlists) {
        m.clear()
        const st = Merge.create("q", ["youtube"], "all")
        Merge.begin(st, m, 4)
        Merge.accept(st, "youtube", Merge.youtubeRows(results, playlists), "")
        Merge.update(st, m)
    }

    TestCase {
        name: "PastedPlaylist"
        when: windowShown

        function init() { opened.clear() }

        function test_the_playlist_leads_the_results() {
            show(answer.results, answer.playlists)
            compare(m.get(0).vid, "PLFHtY7cljv5DXfsogCl1g_hSVfdWQjo9K")
            verify(m.get(0).isPlaylist)
            compare(m.get(1).vid, "JN8_4D-faLU")
            verify(!m.get(1).isPlaylist)
        }

        function test_clicking_the_playlist_opens_the_playlist_view() {
            show(answer.results, answer.playlists)
            sv.activate(sv.trackOf(m.get(0)), Qt.LeftButton, 0, 0)
            compare(opened.count, 1)
            compare(opened.signalArguments[0][0], "PLFHtY7cljv5DXfsogCl1g_hSVfdWQjo9K")
            compare(opened.signalArguments[0][1], "meowsic")
            verify(!opened.signalArguments[0][2])
        }

        function test_an_album_link_opens_its_album() {
            show([], [{ playlistId: "OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0", title: "Hold Me in Your Arms",
                        channel: "Rick Astley", videoCount: 0, thumbnail: "", kind: "Album",
                        browseId: "MPREb_UJVkovhBHqE", year: 1988 }])
            sv.activate(sv.trackOf(m.get(0)), Qt.LeftButton, 0, 0)
            compare(opened.count, 1)
            compare(opened.signalArguments[0][0], "OLAK5uy_kFftR4F4OZ_rnM4lusrhrqDQirLSwsZ_0")
            compare(opened.signalArguments[0][2].browseId, "MPREb_UJVkovhBHqE")
        }
    }
}

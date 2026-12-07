import QtQuick
import QtTest
import "../../src/qml/components/skeletonmodel.js" as Flow
import "../../src/qml/components/searchmerge.js" as Merge

// Search rows: a YouTube Music album says its kind and year and no count; a
// count shows only when the source gives one.
Item {
    ListModel { id: m }

    TestCase {
        name: "SearchRows"

        function test_album_label_has_kind_and_year_and_no_count() {
            const row = Flow.toRow({ id: "OLAK5uy_x", title: "Random Access Memories", channel: "Daft Punk",
                                     isPlaylist: true, videoCount: 0, kind: "Album", year: 2013 })
            compare(Flow.playlistLabel(row, true), "Album · 2013")
            compare(Flow.playlistLabel(row, false), "Album · 2013")
        }

        function test_youtube_playlist_with_a_count_is_unchanged() {
            const row = Flow.toRow({ id: "PLx", title: "Mix", channel: "Someone", isPlaylist: true, videoCount: 12 })
            compare(Flow.playlistLabel(row, true), "Playlist · 12 videos")
        }

        function test_one_video_is_singular() {
            const row = Flow.toRow({ id: "PLz", title: "Mix", channel: "Someone", isPlaylist: true, videoCount: 1 })
            compare(Flow.playlistLabel(row, true), "Playlist · 1 video")
        }

        function test_no_count_shows_no_count() {
            const row = Flow.toRow({ id: "PLy", title: "Mix", channel: "Someone", isPlaylist: true, videoCount: 0, kind: "Playlist" })
            compare(Flow.playlistLabel(row, true), "Playlist")
        }

        function test_song_keeps_its_album_through_the_model() {
            m.clear()
            m.append(Flow.blank())
            Flow.apply(m, [{ id: "uSFXOBaqiR8", title: "Veridis Quo (Edit)", channel: "Daft Punk", duration: 165,
                             thumbnail: "", album: "Veridis Quo", albumId: "MPREb_ACdoDdB5hLk", year: 2001,
                             artists: ["Daft Punk", "Someone Else"] }])
            const r = m.get(0)
            compare(r.album, "Veridis Quo")
            compare(r.albumId, "MPREb_ACdoDdB5hLk")
            compare(r.year, 2001)
            compare(r.artists.split("\n"), ["Daft Punk", "Someone Else"])
        }

        function test_channel_results_lead_as_channel_rows() {
            const rows = Merge.youtubeRows([{ id: "v1", title: "T", channel: "A" }],
                                           [{ playlistId: "PL1", title: "P", channel: "A", videoCount: 3 }],
                                           [{ channelId: "UCx", title: "Lofi Girl", thumbnail: "a", subscribers: "15.8M subscribers" }])
            compare(rows.map((r) => r.id), ["UCx", "PL1", "v1"])
            const row = Flow.toRow(rows[0])
            verify(Merge.isChannelRow(row))
            verify(!Merge.isChannelRow(Flow.toRow(rows[1])))
            compare(row.channel + " · " + Flow.playlistLabel(row, true), "15.8M subscribers · Channel")
            compare(Merge.youtubeRows([], [], undefined).length, 0)
        }

        function test_youtube_music_rows_keep_its_own_rank() {
            const t = (id) => ({ id: id, title: id, channel: "A" })
            const rows = Merge.youtubeRows([t("v1"), t("v2"), t("v3")],
                                           [{ playlistId: "ALB", title: "Top album", at: 0 },
                                            { playlistId: "PL2", title: "Ranked after two", at: 2 },
                                            { playlistId: "PL9", title: "Ranked past the list", at: 9 }])
            compare(rows.map((r) => r.id), ["ALB", "v1", "v2", "PL2", "v3", "PL9"])
        }

        function test_channel_ids_survive_the_model_and_come_back_on_the_track() {
            m.clear()
            m.append(Flow.blank())
            Flow.apply(m, [{ id: "v1", title: "T", channel: "A", channelId: "UCa",
                             artists: ["A", "B"], artistIds: ["UCa", "UCb"] }])
            const t = Flow.withIds({ id: "v1" }, m.get(0))
            compare(t.channelId, "UCa")
            compare(t.artistIds, ["UCa", "UCb"])
            compare(t.artists, ["A", "B"])
            // names whose ids are missing are not passed on
            const u = Flow.withIds({ id: "v2" }, { channelId: "", artists: "A\nB", artistIds: "UCa" })
            verify(u.channelId === undefined && u.artistIds === undefined)
        }
    }
}

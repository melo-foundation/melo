import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"
import "../../src/qml/components/skeletonmodel.js" as Flow
import "../../src/qml/components/searchmerge.js" as Merge

Item {
    id: top
    width: 600; height: 300
    ListModel { id: m }
    ListModel { id: shown }
    SearchView { id: sv; anchors.fill: parent; model: shown; layout: "list" }

    TestCase {
        name: "SearchRows"
        when: windowShown

        function titleX(item, text) {
            for (let i = 0; i < item.children.length; i++) {
                const c = item.children[i]
                if (c.visible && c.text === text && c.loading !== undefined) return c.mapToItem(top, 0, 0).x
                const x = titleX(c, text)
                if (x !== undefined) return x
            }
            return undefined
        }

        function test_a_grouped_row_is_inset() {
            compare(Flow.blank().grouped, false)
            compare(Flow.toRow({ id: "v1", title: "T" }).grouped, false)
            compare(Flow.toRow({ id: "v1", title: "T", likelyKey: "t|a|" }).likelyKey, "t|a|")
            shown.clear()
            shown.append(Flow.blank())
            Flow.apply(shown, [{ id: "v1", title: "Leader", channel: "A", duration: 200 },
                               { id: "sc:1", title: "Member", channel: "A", duration: 201, source: "soundcloud", grouped: true }])
            compare(shown.get(1).grouped, true)
            tryVerify(() => titleX(sv, "Member") !== undefined && titleX(sv, "Leader") !== undefined)
            compare(titleX(sv, "Member") - titleX(sv, "Leader"), Theme.gap(24))
            sv.layout = "compact"
            tryVerify(() => titleX(sv, "Member") !== undefined && titleX(sv, "Leader") !== undefined)
            compare(titleX(sv, "Member") - titleX(sv, "Leader"), Theme.gap(24))
            sv.layout = "list"
        }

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

        function test_a_row_keeps_its_private_link() {
            compare(Flow.blank().privateLink, false)
            compare(Flow.toRow({ id: "sc:1", title: "T", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b", privateLink: true }).privateLink, true)
            compare(Flow.toRow({ id: "sc:1", title: "T", privateLink: "yes" }).privateLink, false)
        }

        function test_a_row_keeps_its_song() {
            compare(Flow.blank().songId, "")
            const row = Flow.toRow({ id: "sc:1", title: "T", source: "soundcloud", songId: "song-7" })
            compare(row.songId, "song-7")
            compare(Flow.toRow({ id: "x", title: "T" }).songId, "")
            compare(Flow.withIds({ id: "sc:1" }, row).songId, "song-7")
        }

        function test_a_library_track_keeps_its_source() {
            const row = Flow.toRow({ id: "sc:1", title: "T", channel: "C", source: "soundcloud",
                                     pageUrl: "https://soundcloud.com/a/b" })
            compare(row.src, "soundcloud")
            compare(row.pageUrl, "https://soundcloud.com/a/b")
            compare(Flow.toRow({ id: "dQw4w9WgXcQ", title: "T" }).src, "youtube")
        }

        function test_an_unplayable_row_is_faint() {
            const row = Flow.toRow({ id: "nocopy:00ff", title: "Gone", channel: "A", playable: false })
            compare(row.playable, false)
            compare(Flow.ink(row, "text"), "textFaint")
            compare(Flow.ink(row, "textDim"), "textFaint")
            const ok = Flow.toRow({ id: "v1", title: "T" })
            compare(ok.playable, true)
            compare(Flow.blank().playable, true)
            compare(Flow.ink(ok, "text"), "text")
            compare(Flow.ink(ok, "textDim"), "textDim")
            compare(Flow.withIds({ id: "nocopy:00ff" }, row).playable, false)
            verify(Flow.withIds({ id: "v1" }, ok).playable === undefined)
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

        function test_the_songs_copies_survive_the_model() {
            m.clear()
            m.append(Flow.blank())
            Flow.apply(m, [{ id: "sc:1", title: "T", source: "soundcloud", songVideoId: "abcdefghijk",
                             songSources: ["soundcloud", "youtube"], copyCount: 2 },
                           { id: "v2", title: "U" }])
            const t = Flow.withIds({ id: "sc:1" }, m.get(0))
            compare(t.songVideoId, "abcdefghijk")
            compare(t.songSources, ["soundcloud", "youtube"])
            compare(t.copyCount, 2)
            const u = Flow.withIds({ id: "v2" }, m.get(1))
            verify(u.songVideoId === undefined && u.copyCount === undefined && u.songSources === undefined)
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
            const u = Flow.withIds({ id: "v2" }, { channelId: "", artists: "A\nB", artistIds: "UCa" })
            verify(u.channelId === undefined && u.artistIds === undefined)
        }
    }
}

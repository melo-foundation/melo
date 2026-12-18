import QtQuick
import QtTest
import "../../src/qml/components/searchmerge.js" as Merge

Item {
    ListModel { id: m }

    function page(sid, from, n) {
        const out = []
        for (let i = 0; i < n; i++)
            out.push({ id: sid + (from + i), title: sid + " " + (from + i), channel: sid })
        return out
    }
    function vids() {
        const out = []
        for (let i = 0; i < m.count; i++) out.push(m.get(i).placeholder ? "_" : m.get(i).vid)
        return out
    }

    TestCase {
        name: "SearchMerge"

        function init() { m.clear() }

        function test_interleaves_sources_in_turn() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 6)
            compare(vids(), ["_", "_", "_", "_", "_", "_"])
            Merge.accept(st, "a", page("a", 1, 4), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "_", "_", "_", "_", "_"])
            Merge.accept(st, "b", page("b", 1, 4), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b1", "a2", "b2", "a3", "b3"])
            compare(m.get(1).src, "b")
        }

        function test_pasted_web_rows_keep_their_source() {
            const st = Merge.create("https://example.com/music", ["youtube"], "all")
            Merge.begin(st, m, 3)
            Merge.accept(st, "youtube", [{ id: "webpage:https://example.com/music", title: "Music", isPlaylist: true, kind: "Page" },
                                         { id: "web:1", title: "Rain", source: "web" }, { id: "v1", title: "Video" }], "")
            Merge.update(st, m)
            compare(vids(), ["webpage:https://example.com/music", "web:1", "v1"])
            compare(m.get(1).src, "web")
            compare(m.get(2).src, "youtube")
        }

        function test_pasted_address_keeps_rows_of_its_site() {
            const rows = [{ id: "s1", pageUrl: "https://soundcloud.com/a/b" }, { id: "s2", pageUrl: "https://example.com/x" },
                          { id: "s3", pageUrl: "" }]
            compare(Merge.ofPastedSite("https://on.soundcloud.com/xyz", rows).map((r) => r.id), ["s1"])
            compare(Merge.ofPastedSite("https://www.example.com:8080/page", rows).map((r) => r.id), ["s2"])
            compare(Merge.ofPastedSite("first light", rows).length, 3)
        }

        function test_late_source_never_moves_shown_rows() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 4)
            Merge.accept(st, "a", page("a", 1, 8), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "_", "_", "_"])
            verify(Merge.waitingOnSource(st))
            Merge.expireGrace(st, m)
            compare(vids(), ["a1", "a2", "a3", "a4"])
            Merge.accept(st, "b", page("b", 1, 4), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3", "a4"])
            Merge.grow(st, m, 4, 4)
            compare(vids(), ["a1", "a2", "a3", "a4", "b1", "a5", "b2", "a6"])
        }

        function test_paging_fetches_each_source_with_more() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 4)
            Merge.accept(st, "a", page("a", 1, 2), "a-next")
            Merge.accept(st, "b", page("b", 1, 2), "b-next")
            compare(Merge.update(st, m), [])
            compare(vids(), ["a1", "b1", "a2", "b2"])
            const fetch = Merge.grow(st, m, 4, 3)
            compare(fetch.sort(), ["a", "b"])
            compare(vids(), ["a1", "b1", "a2", "b2", "_", "_", "_"])
            Merge.accept(st, "b", page("b", 3, 2), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b1", "a2", "b2", "_", "_", "_"])
            Merge.accept(st, "a", page("a", 3, 2), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b1", "a2", "b2", "a3", "b3", "a4", "b4"])
            verify(!Merge.canGrow(st))
        }

        function test_failed_source_drops_out() {
            const st = Merge.create("q", ["a", "b", "c"], "all")
            Merge.begin(st, m, 6)
            Merge.accept(st, "a", page("a", 1, 3), "")
            Merge.fail(st, "b")
            Merge.accept(st, "c", [], "token")
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3"])
            verify(!Merge.initialLoading(st))
            verify(!Merge.canGrow(st))
        }

        function test_failed_source_adds_no_row() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 4)
            Merge.accept(st, "a", page("a", 1, 3), "")
            Merge.fail(st, "b", { text: "No answer from 127.0.0.1.", fix: "retry" })
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3"])
            compare(Merge.notices(st), { b: { text: "No answer from 127.0.0.1.", fix: "retry" } })
            verify(!Merge.canGrow(st))
            Merge.setFilter(st, m, "b", 4)
            compare(m.count, 0)
            Merge.setFilter(st, m, "a", 4)
            compare(vids(), ["a1", "a2", "a3"])
        }

        function test_failed_source_never_holds_other_sources() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 3)
            Merge.fail(st, "a", { text: "Wrong user or password.", fix: "setup" })
            Merge.update(st, m)
            compare(vids(), ["_", "_", "_"])
            Merge.accept(st, "b", page("b", 1, 2), "")
            Merge.update(st, m)
            compare(vids(), ["b1", "b2"])
            verify(!Merge.initialLoading(st))
        }

        function test_retry_asks_the_failed_source_again() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 4)
            Merge.accept(st, "a", page("a", 1, 3), "")
            Merge.fail(st, "b", { text: "No answer.", fix: "retry" })
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3"])
            verify(Merge.retry(st, m, "b"))
            compare(Merge.notices(st), {})
            compare(vids(), ["a1", "a2", "a3", "_"])
            verify(Merge.anyFetching(st))
            verify(!Merge.retry(st, m, "b"), "a source not failed has nothing to retry")
            verify(!Merge.fail(st, "a", { text: "No answer.", fix: "retry" }), "a source not asking cannot fail")
            Merge.accept(st, "b", page("b", 1, 2), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3", "b1"])
        }

        function test_failed_next_page_keeps_its_rows() {
            const st = Merge.create("q", ["b"], "all")
            Merge.begin(st, m, 2)
            Merge.accept(st, "b", page("b", 1, 2), "b-next")
            Merge.update(st, m)
            compare(Merge.grow(st, m, 2, 2), ["b"])
            Merge.fail(st, "b", { text: "No answer.", fix: "retry" })
            Merge.update(st, m)
            compare(vids(), ["b1", "b2"])
            compare(Merge.notices(st).b.text, "No answer.")
            verify(Merge.retry(st, m, "b"))
            compare(st.src["b"].cont, "b-next")
        }

        function test_all_sources_empty_leaves_no_rows() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 6)
            Merge.accept(st, "a", [], "")
            Merge.update(st, m)
            compare(m.count, 6)
            Merge.fail(st, "b")
            Merge.update(st, m)
            compare(m.count, 0)
            verify(!Merge.initialLoading(st))
        }

        function test_chip_collapses_to_one_source_and_back() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 6)
            Merge.accept(st, "a", page("a", 1, 5), "")
            Merge.accept(st, "b", page("b", 1, 2), "")
            Merge.update(st, m)
            const all = vids()
            compare(all, ["a1", "b1", "a2", "b2", "a3", "a4"])
            Merge.setFilter(st, m, "b", 6)
            compare(vids(), ["b1", "b2"])
            Merge.setFilter(st, m, "a", 6)
            compare(vids(), ["a1", "a2", "a3", "a4", "a5"])
            Merge.setFilter(st, m, "all", 6)
            compare(vids(), all)
        }

        function test_paging_under_a_chip_pages_that_source_only() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 2)
            Merge.accept(st, "a", page("a", 1, 2), "a-next")
            Merge.accept(st, "b", page("b", 1, 2), "b-next")
            Merge.update(st, m)
            Merge.setFilter(st, m, "b", 2)
            compare(vids(), ["b1", "b2"])
            compare(Merge.grow(st, m, 2, 2), ["b"])
            compare(vids(), ["b1", "b2", "_", "_"])
            Merge.accept(st, "b", page("b", 3, 2), "")
            Merge.update(st, m)
            compare(vids(), ["b1", "b2", "b3", "b4"])
            Merge.setFilter(st, m, "all", 2)
            compare(vids(), ["a1", "b1"])
        }

        function test_chip_short_of_its_page_shows_skeletons_not_other_rows() {
            const st = Merge.create("q", ["a", "b"], "all")
            Merge.begin(st, m, 6)
            Merge.accept(st, "a", page("a", 1, 6), "")
            Merge.accept(st, "b", page("b", 1, 2), "b-next")
            compare(Merge.update(st, m), ["b"])
            compare(vids(), ["a1", "b1", "a2", "b2", "a3", "_"])
            compare(Merge.setFilter(st, m, "b", 6), [])
            compare(vids(), ["b1", "b2", "_", "_", "_", "_"])
        }

        function test_stale_answer_is_ignored() {
            const st = Merge.create("q", ["a"], "all")
            Merge.begin(st, m, 2)
            verify(Merge.accept(st, "a", page("a", 1, 2), ""))
            verify(!Merge.accept(st, "a", page("x", 1, 2), ""))
            verify(!Merge.accept(st, "zz", page("x", 1, 2), ""))
        }

        function test_merge_folds_a_later_copy() {
            const st = Merge.create("q", ["youtube", "soundcloud"], "all", { merge: true, group: false })
            Merge.begin(st, m, 3)
            Merge.accept(st, "youtube", [{ id: "v1", title: "Song", songId: "song:a" },
                                         { id: "v2", title: "Two", songId: "song:v2" }], "")
            Merge.accept(st, "soundcloud", [{ id: "sc1", title: "Song", songId: "song:a" },
                                            { id: "sc2", title: "Other", songId: "song:sc2" }], "")
            Merge.update(st, m)
            compare(vids(), ["v1", "sc2", "v2"])
            verify(!Merge.canGrow(st))
            Merge.setFilter(st, m, "soundcloud", 3)
            compare(vids(), ["sc1", "sc2"])
            const off = Merge.create("q", ["youtube", "soundcloud"], "all", { merge: false, group: false })
            m.clear()
            Merge.begin(off, m, 4)
            Merge.accept(off, "youtube", [{ id: "v1", title: "Song", songId: "song:a" }], "")
            Merge.accept(off, "soundcloud", [{ id: "sc1", title: "Song", songId: "song:a" }], "")
            Merge.update(off, m)
            compare(vids(), ["v1", "sc1"])
        }

        function test_merged_row_takes_another_copys_art() {
            const st = Merge.create("q", ["folder", "youtube"], "all", { merge: true, group: false })
            Merge.begin(st, m, 3)
            Merge.accept(st, "folder", [{ id: "f1", title: "Song", songId: "song:a" },
                                        { id: "f2", title: "Two", songId: "song:b", thumbnail: "file:///c/two.jpg" }], "")
            Merge.update(st, m)
            compare(vids(), ["f1", "_", "_"])
            compare(m.get(0).thumbnail, "")
            Merge.accept(st, "youtube", [{ id: "v1", title: "Song", songId: "song:a", thumbnail: "https://i.ytimg.com/vi/v1/a.jpg" },
                                         { id: "v3", title: "Four", songId: "song:d", thumbnail: "https://i.ytimg.com/vi/v3/a.jpg" },
                                         { id: "v2", title: "Two", songId: "song:b", thumbnail: "https://i.ytimg.com/vi/v2/a.jpg" }], "")
            Merge.update(st, m)
            compare(vids(), ["f1", "v3", "f2"])
            compare(m.get(0).thumbnail, "https://i.ytimg.com/vi/v1/a.jpg")
            compare(m.get(0).src, "folder")
            compare(m.get(2).thumbnail, "file:///c/two.jpg")
            Merge.setFilter(st, m, "youtube", 3)
            compare(m.get(0).thumbnail, "https://i.ytimg.com/vi/v1/a.jpg")

            const st2 = Merge.create("q", ["folder", "youtube"], "all", { merge: true, group: false })
            m.clear()
            Merge.begin(st2, m, 2)
            Merge.accept(st2, "youtube", [{ id: "v9", title: "Nine", songId: "song:n" },
                                          { id: "v1", title: "Song", songId: "song:a", thumbnail: "https://i.ytimg.com/vi/v1/a.jpg" }], "")
            Merge.accept(st2, "folder", [{ id: "f1", title: "Song", songId: "song:a" }], "")
            Merge.update(st2, m)
            compare(vids(), ["f1", "v9"])
            compare(m.get(0).thumbnail, "https://i.ytimg.com/vi/v1/a.jpg")
            const off = Merge.create("q", ["folder", "youtube"], "all", { merge: false, group: false })
            m.clear()
            Merge.begin(off, m, 2)
            Merge.accept(off, "folder", [{ id: "f1", title: "Song", songId: "song:a" }], "")
            Merge.accept(off, "youtube", [{ id: "v1", title: "Song", songId: "song:a", thumbnail: "https://i.ytimg.com/vi/v1/a.jpg" }], "")
            Merge.update(off, m)
            compare(vids(), ["f1", "v1"])
            compare(m.get(0).thumbnail, "")
        }

        function test_group_pulls_likely_rows_under_their_leader() {
            const st = Merge.create("q", ["a", "b"], "all", { merge: true, group: true })
            Merge.begin(st, m, 5)
            Merge.accept(st, "a", [{ id: "a1", title: "Song", likelyKey: "song|x|", duration: 200, songId: "s1" },
                                   { id: "a2", title: "Two", likelyKey: "two|x|", duration: 100, songId: "s2" },
                                   { id: "a3", title: "Song", likelyKey: "song|x|", duration: 300, songId: "s3" }], "")
            Merge.accept(st, "b", [{ id: "b1", title: "Three", likelyKey: "three|y|", duration: 90, songId: "s4" },
                                   { id: "b2", title: "Song", likelyKey: "song|x|", duration: 213, songId: "s5" }], "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b2", "b1", "a2", "a3"])
            compare(m.get(1).grouped, true)
            for (const i of [0, 2, 3, 4]) compare(m.get(i).grouped, false)
            verify(!Merge.canGrow(st))
            Merge.setFilter(st, m, "b", 5)
            compare(vids(), ["b1", "b2"])
            compare(m.get(1).grouped, false)
            Merge.setFilter(st, m, "all", 5)
            compare(vids(), ["a1", "b2", "b1", "a2", "a3"])
            compare(m.get(1).grouped, true)
        }

        function test_a_late_group_member_never_moves_shown_rows() {
            const st = Merge.create("q", ["a", "b"], "all", { merge: true, group: true })
            Merge.begin(st, m, 2)
            Merge.accept(st, "a", [{ id: "a1", title: "Song", likelyKey: "song|x|", duration: 200, songId: "s1" },
                                   { id: "a2", title: "Two", likelyKey: "two|x|", duration: 100, songId: "s2" }], "")
            Merge.update(st, m)
            Merge.expireGrace(st, m)
            compare(vids(), ["a1", "a2"])
            Merge.accept(st, "b", [{ id: "b1", title: "Song", likelyKey: "song|x|", duration: 201, songId: "s3" }], "")
            Merge.update(st, m)
            compare(vids(), ["a1", "a2"])
            Merge.grow(st, m, 2, 2)
            compare(vids(), ["a1", "a2", "b1"])
            compare(m.get(2).grouped, false)
        }

        function test_group_off_keeps_the_round_robin() {
            const st = Merge.create("q", ["a", "b"], "all", { merge: true, group: false })
            Merge.begin(st, m, 4)
            Merge.accept(st, "a", [{ id: "a1", title: "Song", likelyKey: "song|x|", duration: 200, songId: "s1" },
                                   { id: "a2", title: "Two", likelyKey: "two|x|", duration: 100, songId: "s2" }], "")
            Merge.accept(st, "b", [{ id: "b1", title: "Three", likelyKey: "three|y|", duration: 90, songId: "s3" },
                                   { id: "b2", title: "Song", likelyKey: "song|x|", duration: 201, songId: "s4" }], "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b1", "a2", "b2"])
            for (let i = 0; i < 4; i++) compare(m.get(i).grouped, false)
        }

        function test_removing_a_pulled_row_keeps_the_rest() {
            const st = Merge.create("q", ["a", "b"], "all", { merge: true, group: true })
            Merge.begin(st, m, 3)
            Merge.accept(st, "a", [{ id: "a1", title: "Song", likelyKey: "k", duration: 200, songId: "s1" },
                                   { id: "a2", title: "Two", likelyKey: "t", duration: 100, songId: "s2" }], "")
            Merge.accept(st, "b", [{ id: "b1", title: "Three", likelyKey: "u", duration: 90, songId: "s3" },
                                   { id: "b2", title: "Song", likelyKey: "k", duration: 201, songId: "s4" }], "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b2", "b1"])
            Merge.removeRow(st, m, Merge.findRow(st, (r) => r.vid === "b2"))
            compare(vids(), ["a1", "b1"])
            Merge.grow(st, m, 2, 2)
            compare(vids(), ["a1", "b1", "a2"])
        }

        function test_removed_row_leaves_the_model() {
            const st = Merge.create("q", ["a"], "all")
            Merge.begin(st, m, 3)
            Merge.accept(st, "a", page("a", 1, 3), "")
            Merge.update(st, m)
            const row = Merge.findRow(st, (r) => r.vid === "a2")
            Merge.removeRow(st, m, row)
            compare(vids(), ["a1", "a3"])
            Merge.patchRow(st, m, Merge.findRow(st, (r) => r.vid === "a3"), { title: "renamed" })
            compare(m.get(1).title, "renamed")
        }

        function test_shown_names_change_rows_in_place() {
            const st = Merge.create("q", ["a"], "all")
            Merge.begin(st, m, 3)
            Merge.accept(st, "a", page("a", 1, 3), "")
            Merge.update(st, m)
            Merge.show(st, m, [{ id: "a2", shownTitle: "Gunjou", shownArtist: "YOASOBI" }])
            compare(vids(), ["a1", "a2", "a3"])
            compare(m.get(1).shownTitle, "Gunjou")
            compare(m.get(1).shownArtist, "YOASOBI")
            compare(m.get(1).title, "a 2", "the row's own title stays")
            compare(m.get(0).shownTitle, "")
            Merge.show(st, m, [{ id: "a2", shownTitle: "Later", shownArtist: "X" }, { id: "a3", shownTitle: "E", shownArtist: "" }])
            compare(m.get(1).shownTitle, "Gunjou")
            compare(m.get(2).shownTitle, "E")
            Merge.setFilter(st, m, "a", 3)
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3"])
            Merge.show(st, m, [{ id: "a1", shownTitle: "First", shownArtist: "" }])
            compare(m.get(0).shownTitle, "First")
            compare(m.get(1).shownTitle, "Gunjou", "and the row changed before keeps it")
        }
    }
}

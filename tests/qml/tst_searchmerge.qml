import QtQuick
import QtTest
import "../../src/qml/components/searchmerge.js" as Merge

// Merged search: "all" interleaves sources, shown rows never move, a chip is
// one source's own list.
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
            // a1 shows; b's turn waits with the skeletons in place
            compare(vids(), ["a1", "_", "_", "_", "_", "_"])
            Merge.accept(st, "b", page("b", 1, 4), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "b1", "a2", "b2", "a3", "b3"])
            compare(m.get(1).src, "b")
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
            // b answers late: nothing on screen changes
            Merge.accept(st, "b", page("b", 1, 4), "")
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3", "a4"])
            // it interleaves into the tail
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
            // the faster page waits for its partner's turn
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
            Merge.accept(st, "c", [], "token")   // empty page: exhausted
            Merge.update(st, m)
            compare(vids(), ["a1", "a2", "a3"])
            verify(!Merge.initialLoading(st))
            verify(!Merge.canGrow(st))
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
            // only b's rows, no hidden or placeholder rows between them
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
            // "all" saw b's new page land in its buffer, not on screen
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
            // b has 2 rows and its next page coming: the other 4 slots wait as skeletons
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
    }
}

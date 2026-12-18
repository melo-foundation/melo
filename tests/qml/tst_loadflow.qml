import QtQuick
import QtTest
import "../../src/qml/components/skeletonmodel.js" as Flow

Item {
    ListModel { id: m }

    function realCount() {
        let n = 0
        for (let i = 0; i < m.count; i++) if (m.get(i).placeholder !== true) n++
        return n
    }

    TestCase {
        name: "LoadFlow"

        function rows(n, prefix) {
            const out = []
            for (let i = 0; i < n; i++)
                out.push({ id: prefix + i, title: "t" + i, channel: "c",
                           duration: 60, thumbnail: "" })
            return out
        }

        function test_a_mismatch_never_shrinks_midflow() {
            const st = Flow.beginLoad(m, 25)
            compare(m.count, 25)

            let wantMore = Flow.acceptBatch(m, st, rows(20, "a"), true)
            compare(m.count, 25)
            compare(realCount(), 20)
            compare(Flow.placeholdersLeft(m, st), 5)
            verify(wantMore, "5 placeholders remain + source has more -> fetch")

            wantMore = Flow.acceptBatch(m, st, rows(20, "b"), true)
            compare(m.count, 40)
            compare(realCount(), 40)
            verify(!wantMore, "no placeholders left -> normal pagination takes over")
        }

        function test_b_exhaustion_trims_once() {
            const st = Flow.beginLoad(m, 25)
            Flow.acceptBatch(m, st, rows(20, "a"), true)
            compare(m.count, 25)
            const wantMore = Flow.acceptBatch(m, st, rows(3, "b"), false)
            compare(m.count, 23)
            compare(realCount(), 23)
            verify(!wantMore)
        }

        function test_c_small_window_overflow_appends() {
            const st = Flow.beginLoad(m, 8)
            const wantMore = Flow.acceptBatch(m, st, rows(20, "a"), true)
            compare(m.count, 20)
            compare(realCount(), 20)
            verify(!wantMore, "no placeholders left")
        }

        function test_d_no_results() {
            const st = Flow.beginLoad(m, 12)
            const wantMore = Flow.acceptBatch(m, st, [], false)
            compare(m.count, 0)
            verify(!wantMore)
        }

        function test_f_pagination_append_flow() {
            let st = Flow.beginLoad(m, 20)
            Flow.acceptBatch(m, st, rows(20, "a"), true)
            compare(m.count, 20)

            st = Flow.beginAppend(m, 4)
            compare(m.count, 24)
            compare(realCount(), 20)
            const wantMore = Flow.acceptBatch(m, st, rows(20, "b"), true)
            compare(m.count, 40)
            compare(realCount(), 40)
            verify(!wantMore)
        }

        function test_g_pagination_failure_removes_tail_only() {
            let st = Flow.beginLoad(m, 10)
            Flow.acceptBatch(m, st, rows(10, "a"), true)
            st = Flow.beginAppend(m, 4)
            compare(m.count, 14)
            Flow.acceptBatch(m, st, [], false)
            compare(m.count, 10)
            compare(realCount(), 10)
        }

        function test_h_grid_counts_complete_rows() {
            for (let w = 200; w <= 2600; w += 97) {
                const cols = Flow.gridCols(w)
                for (let h = 100; h <= 1600; h += 217) {
                    const n = Flow.fillCount("grid", w, h)
                    compare(n % cols, 0, "fillCount " + n + " @ " + w + "x" + h
                            + " not a multiple of " + cols)
                }
                for (let count = 0; count < 47; count++) {
                    const tail = Flow.paginationTail("grid", w, count)
                    verify(tail >= cols, "tail at least one full row")
                    compare((count + tail) % cols, 0,
                            "count " + count + " + tail " + tail + " must land on a row boundary")
                }
            }
        }

        function test_e_monotonic_growth() {
            const st = Flow.beginLoad(m, 30)
            let minSeen = m.count
            const batches = [12, 9, 14, 11]
            for (let i = 0; i < batches.length; i++) {
                Flow.acceptBatch(m, st, rows(batches[i], "p" + i), true)
                verify(m.count >= minSeen, "count never shrank: " + m.count)
                minSeen = m.count
            }
            Flow.acceptBatch(m, st, rows(2, "last"), false)
            compare(realCount(), 12 + 9 + 14 + 11 + 2)
            compare(m.count, realCount())
        }
    }
}

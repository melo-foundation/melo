import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

Item {
    width: 700; height: 500

    ListModel { id: m }
    SearchView { id: sv; anchors.fill: parent; model: m; layout: "list"
                 sources: [{ id: "youtube", name: "YouTube" }, { id: "jf", name: "Jellyfin" }] }
    SignalSpy { id: fixes; target: sv; signalName: "sourceFix" }

    TestCase {
        name: "SearchSourceError"
        when: windowShown

        function all(item, pred, out) {
            for (let i = 0; i < item.children.length; i++) {
                const c = item.children[i]
                if (pred(c)) out.push(c)
                all(c, pred, out)
            }
            return out
        }
        function shown(item) {
            for (let p = item; p; p = p.parent) if (!p.visible || p.opacity === 0) return false
            return true
        }
        function shownNamed(name) { return all(sv, (c) => c.objectName === name && shown(c), []) }
        function within(item, outer) {
            for (let p = item; p; p = p.parent) if (p === outer) return true
            return false
        }
        function results() { return sv.layout === "grid" ? findChild(sv, "searchGrid") : findChild(sv, "searchList") }

        function init() {
            m.clear(); fixes.clear()
            sv.notices = ({})
            sv.skipLine = ""
            sv.sourceFilter = "all"
        }
        function rows(n) {
            for (let i = 0; i < n; i++)
                m.append({ vid: "v" + i, title: "Song " + i, channel: "C", src: "jf", placeholder: false, notice: "" })
        }

        function test_all_shows_no_line() {
            rows(3)
            sv.notices = { jf: { text: "No answer from 127.0.0.1.", fix: "retry" } }
            for (const layout of ["list", "grid"]) {
                sv.layout = layout
                wait(50)
                compare(shownNamed("sourceNotice").length, 0, layout)
                compare(shownNamed("searchEmptyLine").length, 0, layout)
            }
        }

        function click(name, fix) {
            const btn = shownNamed(name)
            compare(btn.length, 1, name)
            wait(Qt.styleHints.mouseDoubleClickInterval + 50)
            mouseClick(btn[0])
            compare(fixes.count, 1)
            compare(fixes.signalArguments[0][0], "jf")
            compare(fixes.signalArguments[0][1], fix)
            fixes.clear()
            return btn[0]
        }

        function run(layout, fix, text, label) {
            sv.layout = layout
            sv.sourceFilter = "jf"
            sv.notices = { jf: { text: text, fix: fix } }
            tryVerify(() => shownNamed("searchEmptyLine").length === 1, 2000, layout)
            compare(shownNamed("searchEmptyLine")[0].text, text)
            compare(shownNamed("sourceNotice").length, 0, "no line over no results")
            const line = shownNamed("searchEmptyLine")[0]
            const mid = line.mapToItem(sv, line.width / 2, 0).x
            verify(Math.abs(mid - sv.width / 2) < 40, "centred: " + mid)
            compare(click("searchEmpty_" + fix, fix).label, label)

            rows(2)
            tryVerify(() => shownNamed("sourceNotice").length === 1, 2000, layout)
            compare(shownNamed("searchEmptyLine").length, 0)
            const notice = shownNamed("sourceNotice")[0]
            compare(notice.message, text)
            const view = results()
            verify(!within(notice, view), "the line is no row or card")
            verify(notice.mapToItem(sv, 0, 0).y + notice.height <= view.mapToItem(sv, 0, 0).y, "above the results")
            verify(notice.height < 40, "one line: " + notice.height)
            compare(click("sourceNotice_" + fix, fix).label, label)

            sv.sourceFilter = "youtube"
            tryVerify(() => shownNamed("sourceNotice").length === 0, 2000)
            compare(shownNamed("searchEmptyLine").length, 0)
        }

        function test_list_says_it_and_retries() { run("list", "retry", "No answer from 127.0.0.1.", "Retry") }
        function test_grid_says_it_and_sets_up() { run("grid", "setup", "Wrong user or password.", "Set up") }
        function test_list_sets_up() { run("list", "setup", "Wrong user or password.", "Set up") }
        function test_grid_retries() { run("grid", "retry", "No answer from 127.0.0.1.", "Retry") }
        function test_list_clears_filters() { run("list", "filters", "Can't filter by Type.", "Clear filters") }

        function test_all_shows_the_filters_line() {
            rows(2)
            sv.skipLine = "Jellyfin can't filter by Type."
            tryVerify(() => shownNamed("sourceNotice").length === 1, 2000)
            compare(shownNamed("sourceNotice")[0].message, "Jellyfin can't filter by Type.")
            wait(Qt.styleHints.mouseDoubleClickInterval + 50)
            mouseClick(shownNamed("sourceNotice_filters")[0])
            compare(fixes.count, 1)
            compare(fixes.signalArguments[0][1], "filters")
        }
    }
}

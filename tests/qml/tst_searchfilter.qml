import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"
import "../../src/qml/components/searchmerge.js" as Merge

// A source chip leaves only that source's rows in the view: every delegate is
// shown at full size, and grid cells pack with no gaps, in all three layouts.
// The chips are Home's chip bar: they end before the layout keys and scroll past them.
Item {
    id: rootItem
    width: 900; height: 600

    ListModel { id: m }
    property var st: null

    SearchView {
        id: sv
        anchors.fill: parent
        model: m
        sources: [{ id: "youtube", name: "YouTube" }, { id: "b", name: "B" }]
        onSourceFilterChanged: if (rootItem.st) Merge.setFilter(rootItem.st, m, sourceFilter, 6)
    }

    function page(sid, n) {
        const out = []
        for (let i = 1; i <= n; i++) out.push({ id: sid + i, title: sid + " " + i, channel: sid })
        return out
    }

    function delegates(view) {
        const out = []
        const kids = view.contentItem.children
        for (let i = 0; i < kids.length; i++)
            if (kids[i].index !== undefined && kids[i].model !== undefined && kids[i].index >= 0)
                out.push(kids[i])
        return out
    }

    TestCase {
        name: "SearchFilter"
        when: windowShown

        function load() {
            sv.sourceFilter = "all"
            m.clear()
            rootItem.st = Merge.create("q", ["youtube", "b"], "all")
            Merge.begin(rootItem.st, m, 8)
            Merge.accept(rootItem.st, "youtube", page("y", 6), "")
            Merge.accept(rootItem.st, "b", page("b", 3), "")
            Merge.update(rootItem.st, m)
        }

        function check(layoutName) {
            sv.layout = layoutName
            load()
            compare(m.count, 8)
            sv.pickFilter("b")
            compare(m.count, 3)
            for (let i = 0; i < m.count; i++) compare(m.get(i).src, "b")
            wait(250)   // transitions settle
            const v = sv.layout === "grid" ? sv.children.filter((c) => c.cellWidth !== undefined)[0]
                                           : sv.children.filter((c) => c.orientation !== undefined)[0]
            const ds = delegates(v).filter((d) => d.opacity > 0.5)
            compare(ds.length, 3, layoutName + " delegates")
            for (const d of ds) {
                verify(d.visible, layoutName + " delegate visible")
                verify(d.height > 0, layoutName + " delegate height")
                compare(d.model.src, "b")
                if (layoutName === "grid") {
                    const col = d.index % v.gcols
                    compare(d.x, col * v.cellWidth, "grid cell packs")
                    compare(d.y, Math.floor(d.index / v.gcols) * v.cellHeight, "grid row packs")
                }
            }
            sv.pickFilter("all")
            compare(m.count, 8)
            compare(m.get(1).src, "b")
        }

        function find(it, name) {
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function test_chips_end_before_the_layout_keys() {
            const bar = find(sv, "sourceChips")
            verify(bar !== null)
            sv.sources = [{ id: "youtube", name: "YouTube" }, { id: "nb", name: "NullBeat (Lossless)" },
                          { id: "sc", name: "SoundCloud" }, { id: "bc", name: "Bandcamp" }]
            rootItem.width = 420
            wait(50)
            const keys = bar.parent.children.filter((c) => c.themeScope === "search.layout")[0]
            verify(keys !== undefined)
            compare(bar.count, 5)
            verify(bar.mapToItem(sv, bar.width, 0).x <= keys.mapToItem(sv, 0, 0).x, "chips end before the layout keys")
            verify(bar.contentWidth > bar.width, "the chips overflow at 420")
            verify(bar.fadeRight)
            compare(Theme.scopeName(bar.row), "search.chips")
            const sc = bar.row.children.filter((c) => c.label === "SoundCloud")[0]
            sc.children.filter((c) => c.hoverEnabled !== undefined)[0].clicked(null)
            compare(sv.sourceFilter, "sc")
            verify(sc.active)
            sv.pickFilter("all")
            rootItem.width = 900
            sv.sources = [{ id: "youtube", name: "YouTube" }, { id: "b", name: "B" }]
            wait(20)
        }

        function test_list() { check("list") }
        function test_compact() { check("compact") }
        function test_grid() { check("grid") }
    }
}

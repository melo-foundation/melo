import QtQuick
import QtQuick.Window
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/views"
import "../../src/qml/components/shadows.js" as Shadows

// ::shadow: one ShaderEffect a surface while its face or a state of it has one, none
// otherwise; a state change restyles it and creates nothing.
Item {
    id: scene
    width: 600; height: 500
    Rectangle { anchors.fill: parent; color: "white" }
    Item {
        id: cell
        x: 20; y: 20; width: 168; height: 160
        MediaTile { id: tile; anchors.fill: parent; anchors.leftMargin: 4; anchors.rightMargin: 4; anchors.bottomMargin: 8
                    title_: "A title"; meta_: "meta" }
    }
    Item {
        id: holder
        x: 260; y: 40; width: 200; height: 120
        Surface { id: menuFace; anchors.fill: parent; role: "menu"; radius: 6
                  readonly property string shadow: "menu" }
    }
    // a theme preview's page: cards in a Row on a Surface that clips
    Surface {
        id: rowHost
        x: 20; y: 260; width: 400; height: 200
        role: "page"; color: "#808080"; clip: true
        Row {
            id: row
            x: 30; y: 10
            MediaTile { id: rowTile; width: 160; height: 150; title_: "In a row"; meta_: "meta" }
        }
    }
    // a pooled grid: cell-wrapped cards, and cards that are the delegate (Library)
    ListModel { id: gridModel; ListElement { t: "a" } ListElement { t: "b" } ListElement { t: "c" } ListElement { t: "d" } }
    GridView {
        id: cellGrid
        x: 0; y: 0; width: 340; height: 500; cellWidth: 168; cellHeight: 160
        reuseItems: true; model: gridModel; visible: false
        delegate: Item {
            GridView.onReused: opacity = 1
            width: 168; height: 160
            MediaTile { anchors.fill: parent; anchors.margins: 4; title_: "cell"; meta_: "m" }
        }
    }
    // a delegate with no pool handlers of its own: the shadow still follows the pool
    ListModel { id: bareModel; ListElement { t: "a" } ListElement { t: "b" } ListElement { t: "c" } ListElement { t: "d" } }
    GridView {
        id: bareGrid
        x: 0; y: 0; width: 340; height: 500; cellWidth: 168; cellHeight: 160
        reuseItems: true; model: bareModel; visible: false
        delegate: Item {
            width: 168; height: 160
            MediaTile { anchors.fill: parent; anchors.margins: 4; title_: "bare"; meta_: "m" }
        }
    }
    GridView {
        id: tileGrid
        x: 0; y: 0; width: 340; height: 500; cellWidth: 168; cellHeight: 160
        reuseItems: true; model: gridModel; visible: false
        delegate: MediaTile {
            GridView.onReused: opacity = 1
            width: 160; height: 152; title_: "tile"; meta_: "m"
        }
    }
    // Library's own card delegates: the track grid's cell and the album/playlist Card
    LibraryView { id: lib; width: 600; height: 500; layout: "grid"; visible: false }
    ListModel { id: libTracks }
    ListModel { id: libCards }
    ContextMenu { id: cm }
    DropMenu { id: dm }
    TestCase {
        name: "Shadows"
        when: windowShown
        property var before: null
        function initTestCase() { Theme.held = true; before = Object.assign({}, Theme.p) }
        function cleanupTestCase() { setPalette({}); Theme.held = false }
        function cleanup() { setPalette({}) }
        function setPalette(extra) {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before, extra)
            Theme.pChanged(); Theme.paletteGen++; wait(20)
        }
        function lay(dx, dy, blur, spread, colour) { return ({ dx: dx, dy: dy, blur: blur, spread: spread, colour: colour }) }
        function cardShadows() {
            return ({ "@parts": true, "@shadows": true,
                      "card::shadow": { layers: [lay(0, 0, 2, 0, "#1f000000"), lay(0, 2, 4, 0, "#24000000")] },
                      "cardSelected::shadow": { layers: [lay(0, 0, 2, 0, "#1f000000"), lay(0, 2, 4, 0, "#24000000")] },
                      "cardHover::shadow": { layers: [lay(0, 0, 2, 0, "#1f000000"), lay(0, 8, 16, 0, "#24000000")] } })
        }
        function items(o) { let n = 1; for (const c of o.children) n += items(c); return n }
        function shadowsIn(o) {
            let n = o.objectName === "surfaceShadow" ? 1 : 0
            for (const c of o.children) n += shadowsIn(c)
            return n
        }

        function test_unset_builds_nothing() {
            compare(shadowsIn(scene), 0)
            const n = items(cell)
            setPalette({ "@parts": true, "card::edge": "#ff0000" })
            compare(shadowsIn(scene), 0, "an edge alone makes no shadow")
            setPalette({})
            compare(items(cell), n)
        }

        function test_a_card_shadow_is_one_item_beside_the_clipping_tile() {
            const n = items(cell)
            setPalette(cardShadows())
            compare(shadowsIn(cell), 1)
            compare(items(cell), n + 1, "one item, every layer in it")
            const sh = findChild(cell, "surfaceShadow")
            compare(sh.parent, cell, "beside the tile, out of its clip")
            verify(tile.clip)
            compare(sh.children.length, 0)
            compare(sh.count, 2)
            compare(sh.reach, 24, "the hover state's reach: blur 16 + dy 8")
            compare(sh.x, tile.x - 24)
            compare(sh.width, tile.width + 48)
            verify(sh.z < tile.z)
            setPalette({})
            compare(shadowsIn(scene), 0, "gone with the palette")
            compare(items(cell), n)
        }

        // built while the palette has moved (paletteGen past 0): still one
        Component { id: lateCell; Item { width: 168; height: 160
            MediaTile { anchors.fill: parent; anchors.margins: 4; title_: "late"; meta_: "m" } } }
        function test_a_card_built_later_has_one_shadow() {
            setPalette(cardShadows())
            verify(Theme.paletteGen > 0)
            const c = lateCell.createObject(scene, { x: 300, y: 300 })
            wait(20)
            compare(shadowsIn(c), 1)
            c.destroy()
        }

        function test_hover_and_playing_restyle_and_create_nothing() {
            setPalette(cardShadows())
            const sh = findChild(cell, "surfaceShadow")
            const rest = sh.g1
            compare(rest, Qt.vector4d(0, 2, 4, 0))
            mouseMove(tile, 20, 20); wait(30)
            compare(sh.now, "cardHover")
            compare(sh.g1, Qt.vector4d(0, 8, 16, 0))
            compare(findChild(cell, "surfaceShadow"), sh, "the same item")
            compare(shadowsIn(cell), 1)
            mouseMove(scene, 590, 490); wait(30)
            compare(sh.g1, rest)
            tile.selected = true; wait(20)
            compare(sh.now, "cardSelected")
            compare(findChild(cell, "surfaceShadow"), sh)
            tile.selected = false
        }

        function test_a_state_set_to_no_shadow_draws_none() {
            const pal = cardShadows()
            pal["cardHover::shadow"] = { layers: [] }
            setPalette(pal)
            const sh = findChild(cell, "surfaceShadow")
            mouseMove(tile, 20, 20); wait(30)
            compare(sh.count, 0)
            verify(!sh.visible, "nothing to draw: hidden")
            compare(findChild(cell, "surfaceShadow"), sh)
            mouseMove(scene, 590, 490); wait(30)
            compare(sh.count, 2)
            verify(sh.visible)
        }

        function test_only_a_state_shadow_still_builds_one() {
            setPalette({ "@parts": true, "@shadows": true,
                         "cardHover::shadow": { layers: [lay(0, 4, 8, 0, "#30000000")] } })
            const sh = findChild(cell, "surfaceShadow")
            verify(sh !== null)
            compare(sh.count, 0, "at rest: none")
            mouseMove(tile, 20, 20); wait(30)
            compare(sh.count, 1)
            mouseMove(scene, 590, 490); wait(30)
        }

        function test_a_surface_that_does_not_clip_holds_its_own() {
            setPalette({ "@parts": true, "@shadows": true,
                         "menu::shadow": { layers: [lay(0, 4, 12, 2, "#40000000")] } })
            const sh = findChild(menuFace, "surfaceShadow")
            compare(sh.parent, menuFace)
            compare(sh.z, -1)
            compare(sh.x, -18)
            compare(sh.radii, Qt.vector4d(6, 6, 6, 6))
            compare(sh.c0, Qt.vector4d(0, 0, 0, 0x40 / 255))
            compare(shadowsIn(cell), 0, "the card's face sets none")
        }

        function test_a_positioner_is_skipped_and_the_shadow_stays_over_the_page() {
            setPalette(cardShadows())
            const sh = findChild(rowHost, "surfaceShadow")
            compare(sh.parent, rowHost, "not laid out by the row")
            compare(sh.x, row.x + rowTile.x - sh.reach)
            compare(row.children.length, 1)
            compare(sh.z, row.z)
            const kids = rowHost.children
            verify(kids.indexOf(sh) > kids.indexOf(row), "over the row's cards, as in a grid")
            verify(kids.indexOf(sh) > 0, "over the page's own fill")
        }

        // over every card of an item view, past the cell; hidden with a pooled card
        function test_grid_cards_cast_over_the_content_and_hide_when_pooled() {
            setPalette(cardShadows())
            cellGrid.visible = true; tileGrid.visible = true; wait(50)
            for (const g of [cellGrid, tileGrid]) {
                const shs = g.contentItem.children.filter(c => c.objectName === "surfaceShadow")
                compare(shs.length, 4, g === cellGrid ? "cell-wrapped" : "the tile is the delegate")
                for (const sh of shs) { compare(sh.z, 1.5); verify(sh.visible) }
            }
            gridModel.remove(3); gridModel.remove(2); wait(50)
            for (const g of [cellGrid, tileGrid]) {
                const shs = g.contentItem.children.filter(c => c.objectName === "surfaceShadow")
                compare(shs.filter(sh => sh.visible).length, 2, "the pooled cards' shadows are hidden")
            }
            gridModel.append({ t: "c" }); gridModel.append({ t: "d" }); wait(50)
            for (const g of [cellGrid, tileGrid]) {
                const shs = g.contentItem.children.filter(c => c.objectName === "surfaceShadow")
                compare(shs.length, 4, "reused, none made")
                compare(shs.filter(sh => sh.visible).length, 4)
            }
            cellGrid.visible = false; tileGrid.visible = false
        }

        function test_a_pooled_card_without_handlers_hides_its_shadow() {
            setPalette(cardShadows())
            bareGrid.visible = true; wait(50)
            const shown = () => bareGrid.contentItem.children.filter(c => c.objectName === "surfaceShadow" && c.visible).length
            compare(shown(), 4)
            bareModel.clear(); wait(50)
            compare(shown(), 0, "every pooled card's shadow hidden")
            bareModel.append({ t: "x" }); wait(50)
            compare(shown(), 1, "the reused card's shadow back, the rest hidden")
            bareModel.append({ t: "b" }); bareModel.append({ t: "c" }); bareModel.append({ t: "d" }); wait(50)
            compare(shown(), 4)
            bareGrid.visible = false
        }

        // pooling hides a Library card's shadow alone: the card's own visible never flips
        function test_a_pooled_library_card_keeps_its_visible_and_hides_its_shadow() {
            const views = []
            ;(function walk(it) {
                if (it.cellWidth !== undefined && it.reuseItems) views.push(it)
                for (let i = 0; i < it.children.length; i++) walk(it.children[i])
            })(lib)
            const tracks = views.filter(v => v.holdView !== undefined)
            const cards = views.filter(v => v.parent.cardWidth !== undefined)
            compare(tracks.length, 1, "the track grid")
            verify(cards.length > 0, "the card grids")
            const cardGrid = cards[0]
            const track = (i) => ({ trackId: "t" + i, title: "T" + i, channel: "c", thumbnail: "", duration: 0 })
            const card = (i) => ({ title: "P" + i, meta: "m", thumbnail: "", album: "A" + i, artist: "a",
                                   trackCount: 1, art: "", playlistId: "p" + i, account: false })
            for (let i = 0; i < 4; i++) { libTracks.append(track(i)); libCards.append(card(i)) }
            setPalette(cardShadows())
            tracks[0].model = libTracks
            cardGrid.parent.model = libCards
            cardGrid.parent.viewHeight = 500; cardGrid.parent.visible = true
            lib.visible = true; wait(50)
            // a card face is a delegate (Card) or the tile in a delegate's cell
            const faces = (v) => v.contentItem.children.filter(c => c.objectName !== "surfaceShadow" && c.visible !== undefined
                                                                && (c.title_ !== undefined || c.children.some(k => k.title_ !== undefined)))
            const shown = (v) => v.contentItem.children.filter(c => c.objectName === "surfaceShadow" && c.visible).length
            for (const v of [tracks[0], cardGrid]) {
                compare(faces(v).length, 4)
                compare(shown(v), 4)
            }
            libTracks.remove(3); libTracks.remove(2); libCards.remove(3); libCards.remove(2); wait(50)
            for (const v of [tracks[0], cardGrid]) {
                compare(shown(v), 2, "the pooled cards' shadows are hidden")
                for (const f of faces(v)) verify(f.visible, "a pooled card's own visible is untouched")
            }
            libTracks.append(track(2)); libTracks.append(track(3)); libCards.append(card(2)); libCards.append(card(3)); wait(50)
            for (const v of [tracks[0], cardGrid]) {
                compare(shown(v), 4)
                for (const f of faces(v)) { verify(f.visible); compare(f.opacity, 1) }
            }
            lib.visible = false
            libTracks.clear(); libCards.clear(); wait(20)
        }

        // found again by the map: a palette change makes and walks nothing
        function test_a_palette_change_keeps_every_shadow() {
            setPalette(cardShadows())
            const n = Shadows.count(), sh = findChild(cell, "surfaceShadow")
            verify(n > 0)
            const pal = cardShadows(); pal["card::edge"] = "#ff0000"
            setPalette(pal)
            compare(Shadows.count(), n)
            compare(findChild(cell, "surfaceShadow"), sh)
            setPalette({})
            wait(20)
            compare(Shadows.count(), 0)
        }

        // a popup grows by the reach and its face stays where it opens
        function menuShadow() {
            return ({ "@parts": true, "@shadows": true, "menu::shadow": { layers: [lay(0, 4, 12, 2, "#40000000")] } })
        }
        function test_a_context_menu_makes_room_round_its_face() {
            cm.open(50, 60, [{ label: "Play", act: () => {} }])
            const w0 = cm.menuItem.Window.window.width, h0 = cm.menuItem.Window.window.height
            compare(cm.menuItem.x, 0)
            cm.close()
            setPalette(menuShadow())
            compare(cm.room, 18)
            cm.open(50, 60, [{ label: "Play", act: () => {} }])
            wait(30)
            const win = cm.menuItem.Window.window
            compare(win.width, w0 + 36)
            compare(win.height, h0 + 36)
            compare(cm.menuItem.x, 18)
            compare(cm.menuItem.y, 18)
            compare(cm.menuX, 50, "the face opens where it did")
            compare(cm.menuY, 60)
            verify(findChild(cm.menuItem, "surfaceShadow") !== null)
            cm.close()
        }
        function test_a_dropdown_makes_room_round_its_face() {
            const host = scene.Window.window
            dm.openAt(host, 40, 50, [{ label: "One", act: () => {} }, { label: "Two", act: () => {} }])
            const w0 = dm.width, h0 = dm.height, x0 = dm.x, y0 = dm.y
            dm.close()
            setPalette(menuShadow())
            dm.openAt(host, 40, 50, [{ label: "One", act: () => {} }, { label: "Two", act: () => {} }])
            compare(dm.room, 18)
            compare(dm.width, w0 + 36)
            compare(dm.height, h0 + 36)
            compare(dm.x, x0 - 18)
            compare(dm.y, y0 - 18)
            dm.close()
        }

        // drawn soft outside the face and not under it (an RHI backend only)
        function test_the_shadow_falls_off_outside_the_face() {
            if (scene.GraphicsInfo.api === GraphicsInfo.Software) skip("needs an RHI backend")
            setPalette({ "@parts": true, "@shadows": true,
                         "menu::shadow": { layers: [lay(0, 0, 8, 0, "#ff000000")] } })
            wait(50)
            const img = grabImage(scene)
            const y = holder.y + holder.height
            const near = img.red(360, y + 1), mid = img.red(360, y + 4), far = img.red(360, y + 9)
            verify(near < mid && mid < far, near + " " + mid + " " + far)
            verify(far > 245, "out past the reach: " + far)
        }
    }
}

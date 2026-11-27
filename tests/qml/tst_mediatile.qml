import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A card's edge can be the point of it. A bevelled card is a bevel around a
// picture, unless the picture covers the bevel, so the picture and the text
// can each be kept inside the card's edge band.
Item {
    width: 400; height: 400
    MediaTile { id: tile; width: 160; title_: "A title"; meta_: "meta" }
    Component { id: tileC; MediaTile { width: 160; title_: "Late"; meta_: "meta" } }
    Surface { id: ownColour; x: 200; y: 40; width: 60; height: 30; role: "window"; borderWidth: 1; borderColor: "#00ff00" }
    Surface { id: framed; x: 200; width: 60; height: 30; role: "button"; borderRole: "border"; borderWidth: 2 }
    TestCase {
        name: "MediaTile"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() { delete Theme.ts.insets; delete Theme.ts.cardArtCorners; delete Theme.ts.cardArtInset; Theme.tsChanged() }
        // one number a side: art all round, text left/right/bottom
        function set(art, text) {
            const ins = {}
            if (art !== undefined) ins.cardArt = art
            if (text !== undefined) ins.cardText = ({ left: text, top: 0, right: text, bottom: text })
            Theme.ts.insets = ins; Theme.tsChanged(); wait(20)
        }
        function thumb() { for (const c of tile.children) if (c.shimmer !== undefined) return c; return null }
        function textBlock() { for (const c of tile.children) if (c.tscale !== undefined) return c; return null }

        function test_the_playing_card_has_its_own_face_and_no_hover() {
            function ground() { for (const c of tile.children) if (c.role !== undefined) return c; return null }
            compare(ground().role, "card")
            mouseMove(tile, 10, 10); wait(30)
            compare(ground().role, "cardHover", "the card's own hover face")
            mouseMove(tile, 300, 300); wait(30)
            compare(ground().role, "card")
            tile.selected = true
            compare(ground().role, "cardSelected")
            mouseMove(tile, 10, 10); wait(30)
            compare(ground().role, "cardSelectedHover")
            compare(ground().color, Theme.roleColour("cardSelected"), "no hover face over the chosen one until set")
            tile.selected = false
            mouseMove(tile, 300, 300)
        }

        // the playing card's words take the selection inks, the rest the page's
        function test_the_playing_card_takes_the_selection_inks() {
            const col = textBlock().children[0]
            const title = col.children[0], meta = col.children[1]
            compare(title.ink, "text"); compare(meta.ink, "textDim")
            tile.selected = true
            compare(title.ink, "textOnSelected"); compare(meta.ink, "textDimOnSelected")
            tile.selected = false
            compare(title.ink, "text")
        }

        // the card's edge where the theme names one: flat, layered, and per state
        function test_the_card_takes_the_themes_edge() {
            function ground() { return findChild(tile, "cardEdge") }
            compare(ground(), null, "no edge unless named")
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["card::edge"] = "#ff0000"
            Theme.pChanged(); wait(20)
            compare(tile.edge, "card::edge")
            compare(ground().border.width, 1, "a plain colour is a bare ring")
            compare(ground().border.color, Qt.color("#ff0000"))
            Theme.p["card::edge"] = ({ colour: "#ff0000", source: "gradient", params: { speed: 0 } })
            Theme.pChanged(); wait(20)
            verify(ground().borderStyled, "a layered edge draws as a styled ring")
            compare(ground().borderRole, "card::edge")
            tile.selected = true; wait(20)
            compare(ground().borderRole, "card::edge", "the playing card keeps the card's edge")
            Theme.p["cardSelected::edge"] = "#00ff00"
            Theme.pChanged(); wait(20)
            compare(ground().borderColor, Qt.color("#00ff00"), "...unless it has its own")
            tile.selected = false
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
            compare(ground(), null)
        }

        // objects under an item, as scripts/tilecost.sh counts them
        function objects(o) {
            const seen = []
            function walk(x) {
                if (!x || seen.indexOf(x) >= 0) return
                seen.push(x)
                const d = x.data !== undefined ? x.data : x.children
                if (d) for (let j = 0; j < d.length; j++) walk(d[j])
            }
            walk(o)
            return seen.length
        }
        // a card without an edge holds no edge Loader
        function test_no_edge_builds_no_holder() {
            for (const c of tile.data) verify(!(c instanceof Loader), "no Loader on the card")
        }
        // a card built with an edge builds its rings once, none to throw away
        function test_a_new_card_builds_its_rings_once() {
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["card::edge"] = "#ff0000"
            Theme.p["cardArt::edge"] = "#00ff00"
            Theme.pChanged(); wait(20)
            try {
                const t = createTemporaryObject(tileC, tile.parent)
                let rings = 0
                for (const c of t.children) if (/^Card(Art)?Ring/.test(String(c))) ++rings
                compare(rings, 2, "one card ring, one picture ring")
            } finally {
                for (const k in Theme.p) delete Theme.p[k]
                Object.assign(Theme.p, before)
                Theme.pChanged(); wait(20)
            }
        }
        // a plain-colour edge is one bare ring; a fill in any state builds the full Surface
        function test_a_plain_edge_costs_one_object() {
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.pChanged(); wait(20)
            const bare = objects(tile)
            Theme.p["card::edge"] = "#ff0000"
            Theme.pChanged(); wait(20)
            compare(objects(tile) - bare, 1, "a plain edge is one object")
            const ring = findChild(tile, "cardEdge")
            compare(tile.edge, "card::edge")
            compare(ring.border.color, Qt.color("#ff0000"))
            compare(ring.border.width, 1)
            mouseMove(tile, 10, 10); wait(30)
            compare(findChild(tile, "cardEdge"), ring, "a hover builds nothing")
            mouseMove(tile, 300, 300); wait(30)
            Theme.p["cardHover::edge"] = ({ colour: "#00ff00", source: "gradient", params: { speed: 0 } })
            Theme.pChanged(); wait(20)
            const full = findChild(tile, "cardEdge")
            verify(full.borderRole !== undefined, "a fill in a state builds the Surface")
            compare(full.borderRole, "card::edge")
            verify(!full.borderStyled, "at rest the plain colour")
            const atRest = objects(full), all = objects(tile)
            mouseMove(tile, 10, 10); wait(30)
            compare(findChild(tile, "cardEdge"), full, "a hover swaps nothing")
            verify(full.borderStyled)
            compare(objects(full), atRest, "a hover builds no fill chain")
            compare(objects(tile), all)
            mouseMove(tile, 300, 300); wait(30)
            compare(objects(full), atRest, "...and tears none down")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
            compare(findChild(tile, "cardEdge"), null)
            compare(objects(tile), bare)
        }

        // a surface's ring: the plain border, or the styled fill's mask (reading `border`
        // on any other Rectangle would give it one)
        function ringOf(s) {
            const rings = findChild(s, "surfaceRings")
            if (!rings) return s && s.border !== undefined ? s : null
            const plain = rings.children[1]
            if (plain.visible) return plain
            const styled = rings.children[0].item
            return styled ? styled.children[0].children[0] : null
        }
        function ringWidth(s) { const r = ringOf(s); return r ? r.border.width : 0 }
        // an edge's width: 1 unless the entry says, a fill edge too, per state, clamped,
        // restyled in place
        function test_the_edge_takes_its_width() {
            function edge() { return findChild(tile, "cardEdge") }
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["card::edge"] = "#ff0000"
            Theme.pChanged(); wait(20)
            compare(ringWidth(edge()), 1, "a plain colour is 1 px")
            Theme.p["card::edge"] = ({ colour: "#ff0000", width: 3 })
            Theme.pChanged(); wait(20)
            compare(ringWidth(edge()), 3)
            compare(edge().x, 0); compare(edge().width, tile.width, "drawn inside the card")
            Theme.p["card::edge"] = ({ layers: [ "#ff0000", { colour: "#00ff00", source: "gradient", params: { speed: 0 } } ], width: 4 })
            Theme.pChanged(); wait(20)
            verify(edge().borderStyled)
            compare(ringWidth(edge()), 4, "a fill edge's ring is its mask")
            Theme.p["card::edge"] = ({ colour: "#ff0000", width: 2 })
            Theme.p["cardHover::edge"] = ({ colour: "#0000ff", width: 5 })
            Theme.pChanged(); wait(20)
            const was = edge(), ring = ringOf(was)
            compare(ring.border.width, 2)
            mouseMove(tile, 10, 10); wait(30)
            compare(edge(), was, "a state keeps the edge")
            compare(ringOf(was), ring, "...and its ring")
            compare(ring.border.width, 5)
            mouseMove(tile, 300, 300); wait(30)
            compare(ring.border.width, 2)
            Theme.p["card::edge"] = ({ colour: "#ff0000", width: 30 })
            Theme.pChanged(); wait(20)
            compare(ringWidth(edge()), 8, "at most 8")
            Theme.p["card::edge"] = ({ colour: "#ff0000", width: 0 })
            Theme.pChanged(); wait(20)
            compare(ringWidth(edge()), 1, "at least 1")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }

        // any surface's ring: the ::edge entry's width where it has one, else the caller's own
        function test_a_surfaces_ring_takes_the_edge_width() {
            const before = Object.assign({}, Theme.p)
            Theme.p["border"] = "#808080"
            Theme.pChanged(); wait(20)
            compare(ringWidth(framed), 2, "the caller's width for a plain role")
            Theme.p["@parts"] = true
            Theme.p["button::edge"] = ({ colour: "#ff0000", width: 4 })
            Theme.pChanged(); wait(20)
            compare(ringWidth(framed), 4)
            Theme.p["button::edge"] = "#ff0000"
            Theme.pChanged(); wait(20)
            compare(ringWidth(framed), 2, "an edge without a width keeps the caller's")
            Theme.p["window::edge"] = ({ colour: "#ff0000", width: 6 })
            Theme.pChanged(); wait(20)
            compare(ringWidth(ownColour), 1, "a ring with its own colour and no role keeps its width")
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }

        // the picture's own frame where the theme names cardArt::edge, nothing otherwise
        function test_the_picture_takes_the_themes_frame() {
            compare(findChild(tile, "cardArtEdge"), null, "no frame unless named")
            const before = Object.assign({}, Theme.p)
            Theme.p["@parts"] = true
            Theme.p["cardArt::edge"] = "#00ff00"
            Theme.pChanged(); wait(20)
            const f = findChild(tile, "cardArtEdge")
            verify(f !== null)
            compare(f.border.width, 1)
            compare(f.border.color, Qt.color("#00ff00"))
            compare(f.width, thumb().width); compare(f.height, thumb().height)
            compare(findChild(tile, "cardEdge"), null, "the card keeps no edge of its own")
            compare(f.borderRole, undefined, "a plain colour is a bare ring")
            Theme.p["cardArt::edge"] = ({ colour: "#00ff00", source: "gradient", params: { speed: 0 } })
            Theme.pChanged(); wait(20)
            const g = findChild(tile, "cardArtEdge")
            verify(g !== f && g.borderStyled, "a fill builds the full Surface")
            compare(g.width, thumb().width)
            Theme.p["cardArt::edge"] = "#0000ff"
            Theme.pChanged(); wait(20)
            compare(findChild(tile, "cardArtEdge").border.color, Qt.color("#0000ff"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged()
            tryVerify(() => findChild(tile, "cardArtEdge") === null, 1000)
        }
        // the duration badge: black at .75 and white words unless the theme sets them
        function test_the_badge_takes_the_themes_colours() {
            compare(Theme.badge, Qt.rgba(0, 0, 0, 0.75))
            compare(Theme.badgeInk, Qt.color("#ffffff"))
            const before = Object.assign({}, Theme.p)
            Theme.p.badge = "#ffa632"; Theme.p.badgeInk = "#101010"
            Theme.pChanged(); Theme.invalidateRoles(); wait(20)
            compare(Theme.badge, Qt.color("#ffa632"))
            compare(Theme.badgeInk, Qt.color("#101010"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged()
        }
        function test_the_picture_fills_the_top_by_default() {
            set(undefined, undefined)
            compare(Theme.cardInset("cardArt", "left"), 0)
            compare(thumb().x, 0); compare(thumb().y, 0)
            compare(thumb().width, tile.width)
            compare(thumb().bottomRadius, 0)
        }
        function test_inset_art_keeps_the_edge_clear() {
            set(8, 0)
            const t = thumb()
            fuzzyCompare(t.x, 8 * tile.unit, 0.01)
            fuzzyCompare(t.y, 8 * tile.unit, 0.01)
            fuzzyCompare(t.width, tile.width - 16 * tile.unit, 0.01)
            verify(t.height < Math.floor(tile.width * 9 / 16), "narrower, so shorter")
            compare(t.bottomRadius, t.radius, "inside the card, all four corners")
        }
        // From the left, the right and the bottom; the top is the picture
        function test_the_texts_inset_is_three_sided() {
            set(8, 12)
            const t = thumb(), b = textBlock()
            fuzzyCompare(b.y, t.y + t.height, 0.01, "starts under the picture")
            fuzzyCompare(b.x, 12 * tile.unit, 0.01)
            fuzzyCompare(b.width * b.scale, tile.width - 24 * tile.unit, 0.01)
            fuzzyCompare(b.y + b.height * b.scale, tile.height - 12 * tile.unit, 0.01)
        }
        function test_the_default_is_what_a_card_always_was() {
            set(0, undefined)
            compare(Theme.cardInset("cardText", "left"), 8)
            const t = thumb(), b = textBlock()
            compare(b.y, t.height)
            fuzzyCompare(b.x, 8 * tile.unit, 0.01)
            fuzzyCompare(b.width * b.scale, 144 * tile.unit, 0.01)
        }
        function test_no_inset_reaches_the_edges() {
            set(0, 0)
            const b = textBlock()
            compare(b.x, 0)
            fuzzyCompare(b.width * b.scale, tile.width, 0.01)
            fuzzyCompare(b.y + b.height * b.scale, tile.height, 0.01)
        }
        function test_the_corners_can_be_named() {
            set(8, 0)
            Theme.ts.cardArtCorners = "square"; Theme.tsChanged(); wait(20)
            compare(thumb().radius, 0)
            Theme.ts.cardArtCorners = "round"; Theme.tsChanged(); wait(20)
            compare(thumb().radius, Theme.radiusLg)
        }
        // the legacy single-number key still reads
        function test_the_old_key_still_reads() {
            Theme.ts.cardArtInset = 8; Theme.tsChanged(); wait(20)
            compare(Theme.cardInset("cardArt", "left"), 8)
            fuzzyCompare(thumb().x, 8 * tile.unit, 0.01)
        }
        // And four sides: the picture's top and the text's top are their own
        function test_each_side_is_its_own() {
            Theme.ts.insets = ({ cardArt: { left: 4, top: 10, right: 2, bottom: 0 }, cardText: { left: 3, top: 5, right: 7, bottom: 9 } })
            Theme.tsChanged(); wait(20)
            const t = thumb(), b = textBlock()
            fuzzyCompare(t.x, 4 * tile.unit, 0.01); fuzzyCompare(t.y, 10 * tile.unit, 0.01)
            fuzzyCompare(t.width, tile.width - 6 * tile.unit, 0.01)
            fuzzyCompare(b.x, 3 * tile.unit, 0.01)
            fuzzyCompare(b.y, t.y + t.height + 5 * tile.unit, 0.01)
            fuzzyCompare(b.width * b.scale, tile.width - 10 * tile.unit, 0.01)
            fuzzyCompare(b.y + b.height * b.scale, tile.height - 9 * tile.unit, 0.01)
        }
    }
}

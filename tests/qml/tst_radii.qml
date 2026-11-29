import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Corner radii per element: `radii` sets a class or a kind, an unset kind draws
// its site's default radius, and `cornerStyle: squared` zeroes them.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_radii.qml
Item {
    id: root
    width: 700; height: 500

    MediaTile { id: tile; width: 160; title_: "A title"; meta_: "meta"; duration: 61 }
    // a kind site as the components write it, counting its evaluations; built fresh,
    // since a dependency read once (here, height while full) stays for the binding's life
    Component {
        id: probeKind
        Rectangle {
            readonly property var count: ({ n: 0 })
            width: 40; height: 30
            radius: { count.n++; return Theme.radii.card < 0 ? height / 2 : Theme.radii.card }
        }
    }
    SignalSpy { id: radiiSpy; target: Theme; signalName: "radiiChanged" }
    Loader { id: barLoader; x: 0; y: 380; width: 600; height: 90; source: "../../src/qml/components/PlayerBar.qml" }

    TestCase {
        name: "Radii"
        when: windowShown
        // every kind's radius with `radii` unset, at Theme's classes 2 · 4 · 8
        readonly property var today: ({ card: 8, button: 4, iconButton: 4, input: 4, menu: 4, menuItem: 2,
                                        dialog: 8, tooltip: 4, toast: 4, tab: 4, row: 4, badge: 2,
                                        playerFloat: 8, popover: 4, settingsRow: 4 })
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() { delete Theme.ts.radii; delete Theme.ts.cornerStyle; Theme.tsChanged(); wait(20) }
        function set(v) { Theme.ts.radii = v; Theme.tsChanged(); wait(20) }
        function squared() { Theme.ts.cornerStyle = "squared"; Theme.tsChanged(); wait(20) }
        // a kind as a site of height h reads it: full is half of h
        function site(k, h) { const r = Theme.radii[k]; return r < 0 ? h / 2 : r }

        function test_unset_every_kind_draws_as_today() {
            compare(Theme.radii.small, 2); compare(Theme.radii.medium, 4); compare(Theme.radii.large, 8)
            compare(Theme.radiusSm, 2); compare(Theme.radiusMd, 4); compare(Theme.radiusLg, 8)
            for (const k in today) compare(site(k, 40), today[k], k)
            compare(site("chip", 22), 11, "a chip is a pill")
            for (const k in Theme.radiusKinds)
                verify(today[k] !== undefined || k === "chip", "a kind the test does not know: " + k)
        }

        function test_a_class_moves_its_kinds() {
            set({ medium: 5 })
            compare(Theme.radii.button, 5)
            compare(Theme.radii.menu, 5)
            compare(Theme.radiusMd, 5)
            compare(Theme.radii.medium, 5)
            compare(Theme.radii.card, 8)
            compare(Theme.radii.menuItem, 2)
        }

        function test_a_kind_moves_only_itself() {
            set({ card: 4 })
            compare(Theme.radii.card, 4)
            compare(Theme.radii.large, 8)
            compare(Theme.radii.dialog, 8)
            compare(Theme.radii.playerFloat, 8)
        }

        function test_a_kind_names_a_class() {
            set({ button: "large", large: 10 })
            compare(Theme.radii.button, 10)
            compare(Theme.radii.card, 10)
            compare(Theme.radii.iconButton, 4)
        }

        function test_full_is_half_the_height() {
            set({ card: "full", button: "full" })
            compare(site("card", 30), 15)
            compare(site("button", 22), 11)
            compare(site("chip", 40), 20)
        }

        function test_values_are_clamped() {
            set({ card: 50, button: -3, menu: "huge", small: 40 })
            compare(Theme.radii.card, 32)
            compare(Theme.radii.button, 0)
            compare(Theme.radii.menu, 4, "an unknown value is unset")
            compare(Theme.radii.small, 32)
        }

        function test_squared_zeroes_every_kind_and_class() {
            set({ card: 6, medium: 5, badge: 3 })
            squared()
            for (const c of ["small", "medium", "large"]) compare(Theme.radii[c], 0, c)
            for (const k in today) compare(site(k, 40), 0, k)
            compare(site("chip", 22), 0)
            compare(Theme.radiusSm, 0); compare(Theme.radiusLg, 0)
        }

        // an unset badge keeps its fixed 2 under squared
        function test_squared_keeps_an_unset_badge() {
            squared()
            compare(Theme.radii.badge, 2)
        }

        // an unrelated settings write moves no radius; a height moves a site only when it is full
        function test_only_a_radius_change_reevaluates_a_site() {
            const probe = createTemporaryObject(probeKind, root)
            radiiSpy.clear()
            const before = probe.count.n
            Theme.ts.hoverOpacity = 0.31; Theme.tsChanged(); wait(10)
            Theme.ts.hoverOpacity = 0.32; Theme.tsChanged(); wait(10)
            delete Theme.ts.hoverOpacity; Theme.tsChanged(); wait(10)
            compare(radiiSpy.count, 0, "unrelated writes")
            probe.height = 50; wait(10)
            compare(probe.count.n, before, "a height change, radii unset")
            set({ medium: 4 })
            compare(radiiSpy.count, 0, "a value equal to the default")
            set({ card: 6 })
            compare(radiiSpy.count, 1)
            compare(probe.count.n, before + 1)
            compare(probe.radius, 6)
            set({ card: "full" })
            compare(probe.radius, 25)
            probe.height = 30; wait(10)
            compare(probe.radius, 15, "full follows the height")
        }

        function test_classes_keep_fractions() {
            set({ small: 2.5 })
            compare(Theme.radiusSm, 2.5)
        }

        function ground() { for (const c of tile.children) if (c.role !== undefined && c.z === -1) return c; return null }
        function art() { for (const c of tile.children) if (c.shimmer !== undefined) return c; return null }

        function test_the_card_takes_the_card_radius() {
            compare(ground().radius, 8)
            compare(art().radius, 8)
            set({ card: 3 })
            compare(ground().radius, 3)
            compare(art().radius, 3)
            set({ large: 6 })
            compare(ground().radius, 6, "unset, the card follows large")
        }

        function test_the_floating_player_takes_playerFloat() {
            if (barLoader.status !== Loader.Ready) skip("PlayerBar needs the app's context: " + barLoader.status)
            const bar = barLoader.item
            bar.backing = "floating"; wait(50)
            let g = null
            for (const c of bar.children) if (c.kind === "floating") g = c
            verify(g !== null)
            compare(g.topLeftRadius, 8)
            set({ playerFloat: 12 })
            compare(g.topLeftRadius, 12)
            compare(g.bottomRightRadius, 12)
        }
    }
}

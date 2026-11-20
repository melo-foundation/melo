import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// Words on the theme's accent are its textOnAccent ink, not black or white by
// the accent's luminance.
Item {
    id: scene
    width: 400; height: 300

    ThemeTile { id: tile; themeId: "nowhere"; name: "Nowhere"; pinnable: true; pinned: true }
    PluginThemePublisher { id: pub }

    TestCase {
        name: "AccentInk"
        when: windowShown
        property var before: ({})

        function init() {
            before = Object.assign({}, Theme.p)
            // a light accent the theme writes white on
            Theme.p.accent = "#4a9eff"
            Theme.p.textOnAccent = "#ffffff"
            Theme.pChanged(); wait(20)
        }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }

        function test_a_pinned_tile_star_is_the_accent_ink() {
            const fav = findChild(tile, "tileFavourite")
            verify(fav !== null)
            let star = null
            for (const c of fav.children) if (c.name === "star") star = c
            verify(star !== null)
            compare(String(star.color), "#ffffff")
        }
        function test_plugins_get_the_accent_ink() {
            compare(String(pub.values.onAccent), "#ffffff")
        }
    }
}

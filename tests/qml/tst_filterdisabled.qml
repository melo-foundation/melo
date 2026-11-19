import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A disabled select (the Playlist-off search filters) greys through the
// theme's off-control ink, not a flat item fade.
Item {
    width: 320; height: 160

    SelectHead { id: chip; label: "Any time"; width: 120; height: 30 }

    // a chip whose group turns it off, as the filter row does for playlists
    Row {
        id: group; y: 40; enabled: true
        SelectHead { id: grouped; label: "Any"; width: 120; height: 30 }
    }

    TestCase {
        name: "FilterDisabled"
        when: windowShown

        function test_enabled_chip_uses_the_button_ink() {
            chip.enabled = true
            compare(findChild(chip, "selLabel").ink, "textOnButton")
            compare(findChild(chip, "selFace").role, "button")
        }

        // themed off-ink, and no opacity fade
        function test_disabled_chip_drops_to_off_ink() {
            chip.enabled = false
            compare(findChild(chip, "selLabel").ink, "controlOff")
            // its own face, which follows the rest face until a theme sets it
            compare(findChild(chip, "selFace").role, "buttonDisabled")
            compare(chip.opacity, 1)
        }

        // the group's enabled cascades to the chip, and re-inks when back on
        function test_group_enabled_cascades() {
            group.enabled = false
            tryCompare(grouped, "enabled", false)
            compare(findChild(grouped, "selLabel").ink, "controlOff")
            group.enabled = true
            tryCompare(grouped, "enabled", true)
            compare(findChild(grouped, "selLabel").ink, "textOnButton")
        }
    }
}

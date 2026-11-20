import QtQuick
import QtTest
import "../../src/qml/components/screenfit.js" as ScreenFit

// A popup placed on X11 stays inside the work area: past the right or bottom
// edge it opens on the other side of its anchor, and failing that it is clamped.
TestCase {
    name: "ScreenFit"
    // a 1920x1080 screen with a 40 px panel along the bottom
    QtObject {
        id: ctl
        function availableGeometry(w) { return Qt.rect(0, 0, 1920, 1040) }
    }
    QtObject { id: host }

    function test_fits_where_asked() {
        const p = ScreenFit.fit(ctl, host, 100, 100, 200, 300, 100, 100)
        compare(p.x, 100); compare(p.y, 100)
    }
    function test_flips_left_and_up_at_the_corner() {
        const p = ScreenFit.fit(ctl, host, 1850, 1000, 200, 300, 1850, 1000)
        compare(p.x, 1650); compare(p.y, 700)
    }
    function test_clamps_when_no_flip_point() {
        const p = ScreenFit.fit(ctl, host, 1850, 1000, 200, 300)
        compare(p.x, 1720); compare(p.y, 740)
    }
    function test_clamps_when_the_flip_also_crosses() {
        // too tall for either side of the pointer
        const p = ScreenFit.fit(ctl, host, 50, 500, 200, 800, 50, 500)
        compare(p.x, 50); compare(p.y, 240)
    }
    function test_never_left_of_the_work_area() {
        const p = ScreenFit.fit(ctl, host, -30, -10, 200, 300)
        compare(p.x, 0); compare(p.y, 0)
    }
    function test_no_host_is_left_alone() {
        const p = ScreenFit.fit(ctl, null, 1850, 1000, 200, 300)
        compare(p.x, 1850); compare(p.y, 1000)
    }
}

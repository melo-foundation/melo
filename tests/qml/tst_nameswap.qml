import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 400; height: 200
    property bool swapping: false
    property string names: "Upload Title (Official Video)"

    Column {
        x: 10; y: 10; width: 200
        SkeletonText {
            id: line
            width: 200; height: 20
            text: sw.shown
            ink: "text"
            font.pixelSize: 13
        }
        Rectangle { id: below; width: 10; height: 10 }
    }
    NameSwap { id: sw; label: line; text: names; isSwap: () => swapping }

    ScrollText {
        id: plain
        x: 10; y: 100; width: 60
        text: psw.shown
        color: "white"
        font.pixelSize: 13
    }
    NameSwap { id: psw; label: plain; text: names; isSwap: () => swapping }

    TestCase {
        name: "NameSwap"
        when: windowShown

        function cleanup() { swapping = false; names = "Upload Title (Official Video)"; wait(Theme.motionSwap + 100) }

        function test_a_other_changes_show_at_once() {
            names = "Another Song"
            compare(line.text, "Another Song")
            verify(!sw.running)
            compare(line.scroller.opacity, 1)
        }

        function test_b_a_swap_crossfades() {
            const belowY = below.y
            swapping = true
            names = "Proper Title"
            swapping = false
            compare(line.text, "Proper Title")
            verify(sw.running)
            verify(sw.copy !== null)
            compare(sw.copy.text, "Upload Title (Official Video)")
            compare(below.y, belowY)
            verify(sw.copy.parent !== line.parent || !("populate" in sw.copy.parent))
            wait(Theme.motionSwap / 2)
            verify(line.scroller.opacity > 0 && line.scroller.opacity < 1)
            verify(sw.copy.opacity > 0 && sw.copy.opacity < 1)
            tryVerify(() => !sw.running, Theme.motionSwap + 500)
            compare(line.scroller.opacity, 1)
        }

        function test_c_a_second_swap_mid_fade_ends_the_first() {
            swapping = true
            names = "First"
            names = "Second"
            swapping = false
            compare(line.text, "Second")
            compare(sw.copy.text, "First")
            tryVerify(() => !sw.running, Theme.motionSwap + 500)
            compare(line.scroller.opacity, 1)
        }

        function test_d_a_running_marquee_finishes_its_loop() {
            mouseMove(plain, 5, 5)
            tryVerify(() => plain.scrolling, 2000)
            tryVerify(() => plain.marquee && plain.marquee.running, 2000)
            swapping = true
            names = "Proper Title That Also Overflows The Box"
            swapping = false
            compare(plain.text, "Upload Title (Official Video)")
            tryVerify(() => plain.text === "Proper Title That Also Overflows The Box", 15000)
            verify(Math.abs(plain.scrollX) < 1)
            mouseMove(plain, 300, 150)
        }
    }
}

import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 400; height: 100

    SkeletonText {
        id: st
        x: 10; y: 10; width: 300
        text: "An example track title"
        color: "white"
        loading: true
        placeholderWidth: 120
        font.pixelSize: 13
    }

    TestCase {
        name: "SkeletonTextTransitions"
        when: windowShown

        function test_a_initial_loading_is_fully_shown() {
            compare(st.barOpacity, 1.0)
            compare(st.labelOpacity, 0.0)
            compare(st.barWidth, 120)
        }

        function test_b_leaving_loading_morphs() {
            GridUi.memory = "low"
            st.loading = false
            wait(80)
            verify(st.barWidth !== 120, "width morphing: " + st.barWidth)
            compare(st.barOpacity, 1.0)
            tryVerify(() => st.barOpacity > 0.0 && st.barOpacity < 1.0, 1000,
                      "then dissolves")
            verify(Math.abs(st.morphPart.toW - st.implicitWidth) < 2,
                   "bar heads for text width: " + st.morphPart.toW + " vs " + st.implicitWidth)
            const morphPart = st.morphPart
            tryVerify(() => st.barOpacity === 0.0, 1000, "bar fully gone")
            compare(st.labelOpacity, 1.0)
            tryVerify(() => st.bar === null, 1000, "and let go once invisible")
            compare(st.morphPart, null, "with its morph")
            GridUi.memory = "smooth"
        }

        function test_d_smooth_and_balanced_keep_the_bar() {
            GridUi.memory = "balanced"
            st.loading = false
            tryVerify(() => st.barOpacity === 0.0 && st.morphPart && !st.morphPart.running, 1500, "dissolved")
            wait(50)
            verify(st.bar !== null, "kept above Low: a refresh rebuilds nothing")
            GridUi.memory = "smooth"
        }

        function test_c_entering_loading_is_instant() {
            st.loading = true
            compare(st.barOpacity, 1.0)
            compare(st.labelOpacity, 0.0)
            compare(st.barWidth, 120)
        }
    }
}

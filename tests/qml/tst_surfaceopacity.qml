import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 200; height: 120
    Surface { id: surf; anchors.fill: parent; role: "window" }
    Surface { id: plain; width: 10; height: 10; role: "card" }
    Surface { id: flipper; width: 10; height: 10 }
    StyledFill { id: stackFill; width: 10; height: 10 }

    TestCase {
        name: "SurfaceOpacity"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() {
            delete Theme.p.window; delete Theme.p.card; delete Theme.p.hover; delete Theme.ts.opacity
            Theme.pChanged(); Theme.tsChanged(); Theme.held = false
        }
        function setOpacity(role, v) {
            const o = {}
            for (const k in Theme.opacityMap) o[k] = Theme.opacityMap[k]
            o[role] = v
            Theme.ts.opacity = o
            Theme.tsChanged()
        }

        function test_a_styled_surface_carries_its_roles_opacity() {
            Theme.p.window = ({ colour: "#3060ff", source: "opal", params: ({ speed: 0 }) })
            Theme.pChanged()
            verify(surf.styled, "a fill draws this, not the flat rectangle")
            setOpacity("window", 1)
            compare(surf.fillOpacity, 1)
            setOpacity("window", 0.3)
            compare(surf.fillOpacity, 0.3, "the value the master opacity slider writes")
        }

        function test_a_stacked_surface_carries_it_too() {
            Theme.p.window = ({ layers: ["#1c0e15",
                                         ({ colour: "#3060ff", source: "opal", params: ({ speed: 0 }) })] })
            Theme.pChanged()
            verify(surf.styled)
            setOpacity("window", 0.45)
            compare(surf.fillOpacity, 0.45)
            compare(Math.round(surf.color.a * 100) / 100, 0.45,
                    "a plain rectangle paints it through the colour instead")
        }

        function test_a_surface_keeps_the_fill_it_built() {
            Theme.p.hover = ({ colour: "#3060ff", source: "opal", params: ({ speed: 0 }) })
            Theme.pChanged()
            flipper.role = "hover"
            verify(flipper.blending, "a fill draws this")
            verify(flipper.everBlended)
            flipper.role = ""
            verify(!flipper.blending, "the plain rectangle draws it at rest")
            verify(flipper.everBlended, "and what it built is still there")
            delete Theme.p.hover
            Theme.pChanged()
        }

        function test_a_translucent_stack_is_flattened_first() {
            stackFill.layers = [({ colour: "#ff00ff" }), ({ colour: "#000000", opacity: 0.6 })]
            stackFill.opacity = 1
            verify(!stackFill.layer.enabled, "opaque: nothing can show through, so no render target")
            stackFill.opacity = 0.5
            verify(stackFill.layer.enabled, "rendered once, and the opacity applied to that")
            stackFill.layers = [({ colour: "#ff00ff" })]
            verify(!stackFill.layer.enabled, "one layer has nothing under it to show through")
            stackFill.opacity = 1
        }

        function test_an_opaque_layer_hides_what_is_under_it() {
            const covered = [({ source: "gradient", colour: "#ff00ff", params: ({ speed: 1 }) }),
                             ({ colour: "#000000" })]
            compare(Theme.coveredBelow(Theme.layersOf(({ layers: covered }))), 1)
            verify(!Theme.entryMoves(({ layers: covered })), "an animation nobody can see is not one")
            stackFill.layers = covered
            stackFill.opacity = 0.5
            verify(!stackFill.layer.enabled, "one drawn layer needs no render target")
            for (const notCover of [({ colour: "#000000", opacity: 0.9 }),
                                    ({ colour: "#00000080" }),
                                    ({ colour: "#000000", mask: "edge" }),
                                    ({ colour: "#000000", blend: "multiply" }),
                                    ({ source: "gradient", colour: "#000000" })]) {
                const ls = Theme.layersOf(({ layers: [covered[0], notCover] }))
                compare(Theme.coveredBelow(ls), 0, JSON.stringify(notCover) + " covers nothing")
            }
            stackFill.layers = null
            stackFill.opacity = 1
        }

        function test_a_role_without_one_is_opaque() {
            Theme.p.card = ({ colour: "#204060" })
            Theme.ts.opacity = ({})
            Theme.tsChanged()
            compare(plain.fillOpacity, 1, "what a surface with no value of its own gets")
        }
    }
}

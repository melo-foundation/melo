import QtQuick
import QtTest
import "../../src/qml/components/bgcontrols.js" as Bg

// The background's four controls: which rows a type shows, which option each
// one writes, and what a theme from before them still draws.
Item {
    TestCase {
        name: "BgControls"

        function test_rowsByType() {
            const none = { type: "none" }
            for (const c of ["colours", "motion", "amount", "opacity", "image", "direction"])
                verify(!Bg.shows(none, c), "none " + c)
            const want = {
                orbs: "colours,motion,amount,opacity", aurora: "colours,motion,amount,opacity",
                mesh: "colours,motion,opacity", bokeh: "colours,motion,amount,opacity",
                waves: "colours,motion,amount,opacity", particles: "colours,motion,amount,opacity",
                starfield: "colours,motion,amount,opacity", gradient: "colours,opacity,direction",
                image: "amount,opacity,image", "vis-bars": "colours,opacity",
                "vis-radial": "colours,opacity", "vis-oscilloscope": "colours,opacity"
            }
            for (const t in want) {
                const got = ["colours", "motion", "amount", "opacity", "image", "direction"]
                    .filter(c => Bg.shows({ type: t }, c)).join(",")
                compare(got, want[t], t)
            }
            // every type the picker offers has a label
            for (const t of Bg.TYPES) verify(Bg.labelOf(t.value).length > 0)
        }

        function test_controlsWriteEachTypesOwnOption() {
            compare(Bg.patch({ type: "orbs", options: { count: 8, speed: 1 } }, "motion", 2).options,
                    { count: 8, speed: 2 })
            compare(Bg.patch({ type: "starfield", options: { count: 140 } }, "motion", 0.3).options,
                    { count: 140, drift: 0.3 })
            compare(Bg.patch({ type: "aurora", options: {} }, "amount", 6).options, { bands: 6 })
            compare(Bg.patch({ type: "waves", options: {} }, "amount", 3).options, { layers: 3 })
            compare(Bg.patch({ type: "particles", options: {} }, "amount", 50).options, { count: 50 })
            compare(Bg.patch({ type: "image" }, "amount", 30), { blur: 30 })
            compare(Bg.patch({ type: "orbs" }, "opacity", 0.4), { opacity: 0.4 })
            // read back, with each type's old default when unset
            compare(Bg.get({ type: "starfield", options: {} }, "motion"), 0.1)
            compare(Bg.get({ type: "orbs", options: { speed: 0.5 } }, "motion"), 0.5)
            compare(Bg.get({ type: "bokeh" }, "amount"), 15)
            compare(Bg.get({ type: "image", blur: 12 }, "amount"), 12)
            compare(Bg.get({ type: "orbs" }, "opacity"), 1)
            // Still
            verify(!Bg.moves({ type: "orbs", options: { speed: 0 } }))
            verify(Bg.moves({ type: "orbs" }))
            verify(!Bg.moves({ type: "image" }))
        }

        function test_colours() {
            const theirs = ["#112233", "#445566"]
            // Theme follows the theme's colours
            const th = Bg.resolve({ type: "orbs", colours: "theme", options: { count: 8 } }, theirs, null)
            compare(th.options.colors, "#112233,#445566")
            compare(th.options.count, 8)
            compare(Bg.colourMode({ colours: "theme" }), "theme")
            // Custom keeps its own
            const own = Bg.resolve({ type: "starfield", colours: ["#ff0000"] }, theirs, null)
            compare(own.options.palette, ["#ff0000"])
            compare(Bg.colourMode({ colours: ["#ff0000"] }), "custom")
            // a background from before Colours draws as it did and reads as Custom
            const old = { type: "orbs", options: { colors: "#010101,#020202" } }
            compare(Bg.resolve(old, theirs, null), old)
            compare(Bg.colourMode(old), "custom")
            compare(Bg.colours(old, theirs), ["#010101", "#020202"])
            compare(Bg.colours({ type: "aurora" }, theirs), ["#00ff88", "#4a9eff", "#cc3333", "#e06088"])
            compare(Bg.colours({ type: "particles", options: { color: "#abcdef" } }, theirs), ["#abcdef"])
            compare(Bg.colours({ type: "gradient", gradient: "linear-gradient(135deg, #1a2535 0%, #0a1018 100%)" }, theirs),
                    ["#1a2535", "#0a1018"])
            // a gradient with Colours is built from them, in its direction
            const g = Bg.resolve({ type: "gradient", colours: "theme", direction: "horizontal" }, theirs, null)
            compare(g.gradient, "linear-gradient(90deg, #112233, #445566)")
            verify(!Bg.horizontal({ gradient: "linear-gradient(180deg, #000, #111)" }))
            verify(Bg.horizontal({ gradient: "linear-gradient(90deg, #000, #111)" }))
        }

        function test_liveOverlay() {
            const cfg = { type: "orbs", opacity: 0.5, options: { count: 8, speed: 1 } }
            const live = Bg.resolve(cfg, [], { opacity: 0.2, options: { speed: 0 } })
            compare(live.opacity, 0.2)
            compare(live.options.count, 8)
            compare(live.options.speed, 0)
            compare(cfg.opacity, 0.5)   // the stored one is left alone
        }

        function test_extrasByType() {
            const shown = (cfg) => Bg.EXTRAS.filter(e => Bg.extraShown(e, cfg)).map(e => e.l)
            compare(shown({ type: "none" }), [])
            verify(shown({ type: "particles" }).indexOf("Line distance") >= 0)
            verify(shown({ type: "particles", options: { lines: false } }).indexOf("Line distance") < 0)
            verify(shown({ type: "aurora" }).indexOf("Intensity") >= 0)
            verify(shown({ type: "aurora" }).indexOf("Zoom") >= 0)
            verify(shown({ type: "orbs", showInMini: false }).indexOf("Mini zoom") < 0)
            verify(shown({ type: "orbs", perModePosition: true }).indexOf("Mini zoom") >= 0)
            const e = Bg.EXTRAS.find(x => x.k === "twinkle")
            compare(Bg.extraValue(e, { type: "starfield" }), true)
            compare(Bg.extraPatch(e, { type: "starfield", options: { count: 3 } }, false).options, { count: 3, twinkle: false })
        }

        function test_depth() {
            // absent or unknown is On the panels, which every theme from before Depth draws
            compare(Bg.depthOf({ type: "orbs" }), "onPanels")
            compare(Bg.depthOf({ type: "orbs", depth: "under" }), "onPanels")
            compare(Bg.depthOf(null), "onPanels")
            compare(Bg.DEPTHS.map(d => d.value),
                    ["underAll", "onPanels", "overPage", "overPanels", "overBar", "overFrame", "top"])
            for (const d of Bg.DEPTHS) compare(Bg.depthOf({ depth: d.value }), d.value)
            compare(Bg.mainPlane("onPanels"), "underAll")
            compare(Bg.mainPlane("overPage"), "overPage")
            // the mini window has four
            compare(Bg.DEPTHS.map(d => Bg.miniPlane(d.value)),
                    ["underBar", "underBar", "underBar", "underBar", "overBar", "overFrame", "top"])
            // a row of the editor's, shown with any background
            const e = Bg.EXTRAS.find(x => x.k === "depth")
            verify(Bg.extraShown(e, { type: "orbs" }))
            verify(!Bg.extraShown(e, { type: "none" }))
            compare(Bg.extraValue(e, { type: "orbs" }), "onPanels")
            compare(Bg.extraPatch(e, { type: "orbs" }, "top"), { depth: "top" })
        }
    }
}

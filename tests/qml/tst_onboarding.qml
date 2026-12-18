// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/onboarding.js" as Onboarding

TestCase {
    name: "Onboarding"

    function test_three_mood_names_are_offered_to_a_new_user() {
        compare(Onboarding.moodSuggestions([]).length, 3)
    }

    function test_a_name_already_taken_is_not_offered_again() {
        const got = Onboarding.moodSuggestions(["Default", "focus"])
        verify(got.indexOf("Focus") < 0, "Focus offered though focus exists")
        compare(got.length, 3)
    }

    function test_suggestions_run_out_rather_than_repeat() {
        const taken = ["Focus", "Chill", "Gym", "Sleep", "Party", "Study"]
        const left = Onboarding.moodSuggestions(taken)
        compare(left, [])
    }

    function test_crossfade_reads_off_at_zero_and_seconds_otherwise() {
        compare(Onboarding.crossfadeLabel(0), "Off")
        compare(Onboarding.crossfadeLabel(2.5), "2.5s")
        compare(Onboarding.crossfadeLabel(12), "12.0s")
    }

    function test_the_look_offers_the_built_ins_only_modern_first() {
        const themes = [{ id: "gel", name: "Gel", builtIn: true },
                        { id: "custom-aqua", name: "Aqua", builtIn: false },
                        { id: "hifi", name: "Hi-Fi", builtIn: true },
                        { id: "modern", name: "Modern", builtIn: true }]
        compare(Onboarding.lookThemes(themes).map((t) => t.id), ["modern", "hifi", "gel"])
    }

    function test_a_built_in_outside_the_three_comes_after_them() {
        const themes = [{ id: "zeta", name: "Zeta", builtIn: true }, { id: "gel", name: "Gel", builtIn: true }]
        compare(Onboarding.lookThemes(themes).map((t) => t.id), ["gel", "zeta"])
    }

    function withNames(first, fn) {
        const g = Function("return this")(), keep = g.Settings
        const st = { stored: first, writes: [] }
        g.Settings = {
            names: () => st.stored,
            setNames: (list) => { st.writes.push(list); st.stored = list },
            uiGet: (k, f) => f, uiSet: () => {}, homeSource: "youtube", language: "", region: "",
            cookieSource: "guest", metadataAutoEnrich: "off", sendPlayback: true, crossfadeSeconds: 0,
            silenceSkip: false, discordStatus: false, tagYoutubeMusic: true, tagMusicBrainz: true, tagDeezer: true
        }
        Theme.held = true
        const c = Qt.createComponent("../../src/qml/components/OnboardingWindow.qml")
        verify(c.status === Component.Ready, c.errorString())
        const w = c.createObject(null)
        try {
            w.step = 1
            w.show(); waitForRendering(w.contentItem)
            let chips = null
            const walk = (it) => { if (it.objectName === "onboardingNames") chips = it; for (const k of it.children) if (!chips) walk(k) }
            walk(w.contentItem)
            verify(chips !== null)
            fn(chips, st)
        } finally { w.destroy(); g.Settings = keep; Theme.held = false }
    }
    function chipOf(chips, id) {
        for (const k of chips.children) if (k.objectName === "orderChip:" + id) return k
        return null
    }
    function drag(chip, dx) {
        const y = chip.height / 2
        mousePress(chip, chip.width / 2, y)
        for (let i = 1; i <= 12; i++) { mouseMove(chip, chip.width / 2 + i * dx, y); wait(10) }
        mouseRelease(chip, chip.width / 2 + 12 * dx, y)
    }
    Component {
        id: fakeImport
        QtObject {
            property bool offered: true
            property string state: ""
            property real progress: 0
            property string error: ""
            readonly property string from: "~/.config/melo"
            property int starts: 0
            property int declines: 0
            function start() { starts++; state = "copying" }
            function decline() { declines++; offered = false }
        }
    }
    function withImport(fn) {
        const g = Function("return this")(), keepS = g.Settings, keepI = g.ConfigImport
        const imp = fakeImport.createObject(null)
        g.ConfigImport = imp
        g.Settings = { names: () => [], setNames: () => {}, uiGet: (k, f) => f, uiSet: () => {}, homeSource: "youtube",
                       language: "", region: "", cookieSource: "guest", metadataAutoEnrich: "off", sendPlayback: true,
                       crossfadeSeconds: 0, silenceSkip: false, discordStatus: false, tagYoutubeMusic: true,
                       tagMusicBrainz: true, tagDeezer: true }
        Theme.held = true
        const c = Qt.createComponent("../../src/qml/components/OnboardingWindow.qml")
        verify(c.status === Component.Ready, c.errorString())
        const w = c.createObject(null)
        try {
            w.show(); waitForRendering(w.contentItem)
            const find = (it, f) => { if (f(it)) return it; for (const k of it.children) { const r = find(k, f); if (r) return r } return null }
            fn(w, imp, (name) => find(w.contentItem, (it) => it.objectName === name),
               (scope) => find(w.contentItem, (it) => it.themeScope === scope))
        } finally { w.destroy(); imp.destroy(); g.Settings = keepS; g.ConfigImport = keepI; Theme.held = false }
    }

    function test_import_is_offered_first() {
        withImport((w, imp, byName, byScope) => {
            verify(byName("onboardingImport").visible)
            verify(!byName("onboardingPage0").visible)
            compare(byScope("onboarding.back").label, "Start fresh")
            compare(byScope("onboarding.next").label, "Import")
            mouseClick(byScope("onboarding.next"))
            compare(imp.starts, 1)
            imp.progress = 0.42
            verify(byName("importProgress").visible)
            verify(!byScope("onboarding.next").enabled)
            verify(!byScope("onboarding.back").enabled)
            imp.state = "running"
            compare(byName("importStatus").text, "melo is open. Quit it, then Import.")
            verify(byScope("onboarding.next").enabled)
        })
    }

    function test_start_fresh_goes_on_to_the_pages() {
        withImport((w, imp, byName, byScope) => {
            mouseClick(byScope("onboarding.back"))
            compare(imp.declines, 1)
            verify(!byName("onboardingImport").visible)
            verify(byName("onboardingPage0").visible)
            compare(byScope("onboarding.back").label, "Skip")
            compare(byScope("onboarding.next").label, "Next")
        })
    }

    function test_onboarding_names_are_the_same_chips() {
        withNames(["app", "original", "latin"], (chips, st) => {
            compare(chips.ids, ["app", "original", "latin"])
            compare(chips.names, ["Translated", "Native", "Latin"])
            drag(chipOf(chips, "latin"), -30)
            compare(st.writes, [["latin", "app", "original"]])
            compare(chips.ids, ["latin", "app", "original"])
        })
    }
    function test_onboarding_names_chip_moves_forward() {
        withNames(["original", "app", "latin"], (chips, st) => {
            drag(chipOf(chips, "original"), 30)
            compare(st.writes, [["app", "latin", "original"]])
            compare(chips.ids, ["app", "latin", "original"])
        })
    }

    function test_the_plays_switch_names_youtube() {
        const c = Qt.createComponent("../../src/qml/components/OnboardingWindow.qml")
        verify(c.status === Component.Ready, c.errorString())
        const w = c.createObject(null)
        try {
            let row = null
            const walk = (it) => { if (it.themeScope === "onboarding.improveRecommendations") row = it
                                   for (const k of it.children) if (!row) walk(k) }
            walk(w.contentItem)
            verify(row !== null)
            compare(row.themeLabel, "Send plays to YouTube")
            let words = ""
            const text = (it) => { if (typeof it.text === "string" && it.text) words += it.text; for (const k of it.children) text(k) }
            text(row)
            compare(words, "Send plays to YouTube")
        } finally { w.destroy() }
    }
}

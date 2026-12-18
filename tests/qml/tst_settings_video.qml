// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/sourcelists.js" as SL

Item {
    width: 200; height: 100

    TestCase {
        id: tc
        name: "SettingsVideo"
        when: windowShown

        function plugin(id, name, state, video, roles) {
            return { id: id, name: name, state: state, enabled: state === "running",
                     capabilities: ["source"], permissions: {}, warnings: [], grants: {},
                     sources: state === "running" ? [{ id: id, name: name, roles: roles, video: video }] : [] }
        }
        function plugins() {
            return [plugin("soundcloud", "SoundCloud", "running", false, ["stream", "catalogue"]),
                    plugin("niconico", "Niconico", "running", true, ["stream", "catalogue"]),
                    plugin("vimeo", "Vimeo", "stopped", true, ["stream"]),
                    plugin("tags", "Tags", "running", true, ["catalogue"]),
                    plugin("peertube", "PeerTube", "running", true, [])]
        }

        function test_a_video_order_matches_the_sidecar() {
            const ch = SL.videoChoices(plugins())
            compare(ch.map((c) => c.id), ["downloaded", "youtube", "niconico", "peertube"])
            compare(ch.map((c) => c.name), ["Downloaded", "YouTube", "Niconico", "PeerTube"])
            compare(SL.videoChoices(undefined).map((c) => c.id), ["downloaded", "youtube"])
            const nico = SL.videoChoices([plugin("niconico", "Niconico", "running", true, ["stream"])])
            compare(SL.videoOrder(null, nico), ["downloaded", "youtube", "niconico"])
            const two = SL.videoChoices([plugin("niconico", "Niconico", "running", true, ["stream"]),
                                         plugin("vimeo", "Vimeo", "running", true, ["stream"])])
            compare(SL.videoOrder(["youtube", "downloaded"], two), ["youtube", "downloaded", "niconico", "vimeo"])
            compare(SL.videoOrder(["niconico", "youtube", "downloaded"], SL.videoChoices([])),
                    ["niconico", "youtube", "downloaded"])
            compare(SL.videoOrder("x", nico), ["downloaded", "youtube", "niconico"])
            compare(SL.videoOrder(["youtube", 3], nico), ["downloaded", "youtube", "niconico"])
        }

        property var win: null
        property var keep: ({})
        property var vals: ({ videoFrom: "any", videoRanking: "order", videoOrder: undefined, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" })
        property var orderWrites: []
        function setVal(k, v) { const m = Object.assign({}, vals); m[k] = v; vals = m; win.uiGen++ }
        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings }
            g.Settings = {
                playFrom: "order", hideUnplayable: true, merge: "likely", matchBySound: "played",
                groupInSearch: true, history: true, cookieSource: "guest", discordStatus: false,
                playOrder: () => undefined,
                get videoFrom() { return tc.vals.videoFrom }, set videoFrom(v) { tc.setVal("videoFrom", v) },
                get videoRanking() { return tc.vals.videoRanking }, set videoRanking(v) { tc.setVal("videoRanking", v) },
                get videoExtras() { return tc.vals.videoExtras }, set videoExtras(v) { tc.setVal("videoExtras", v) },
                get videoLong() { return tc.vals.videoLong }, set videoLong(v) { tc.setVal("videoLong", v) },
                get videoArtwork() { return tc.vals.videoArtwork }, set videoArtwork(v) { tc.setVal("videoArtwork", v) },
                videoOrder: () => tc.vals.videoOrder,
                setVideoOrder: (ids) => { tc.orderWrites = tc.orderWrites.concat([ids]); tc.setVal("videoOrder", ids) },
                uiGet: (k, f) => f,
                uiSet: (k, v) => {},
                sourcesFor: (list) => undefined
            }
            Theme.held = true
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
            win.pluginList = plugins()
            win.tab = "sources"; wait(50)
        }
        function cleanupTestCase() {
            win.destroy()
            Function("return this")().Settings = keep.Settings
            Theme.held = false
        }
        function cleanup() { vals = { videoFrom: "any", videoRanking: "order", videoOrder: undefined, videoExtras: "skip", videoLong: "skip", videoArtwork: "replace" }; orderWrites = []; win.uiGen++ }

        function find(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function rowOf(key) {
            let hit = null
            const walk = (it) => { if (Theme.scopeName(it) === "settings." + key) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function shown(keys) {
            const out = []
            const walk = (it) => { const sc = Theme.scopeName(it)
                if (keys.indexOf(sc) >= 0 && it.visible) out.push(sc)
                for (const c of it.children) walk(c) }
            walk(win.contentItem)
            return out
        }
        readonly property var videoKeys: ["settings.videoArtwork", "settings.videoExtras", "settings.videoRanking",
                                          "settings.videoOrder", "settings.videoLong", "settings.videoQuality"]

        function test_b_rows_sit_before_video_quality() {
            compare(shown(videoKeys), videoKeys)
            verify(rowOf("videoFrom") === null)
            for (const [key, label] of [["videoArtwork", "Artwork videos"], ["videoExtras", "Video extras"], ["videoRanking", "Video ranking"],
                                        ["videoOrder", "Video order"], ["videoLong", "Long videos"]]) {
                const row = rowOf(key)
                verify(row !== null, key)
                compare(row.name, label)
                compare(row.desc, "")
            }
        }

        function test_c_a_stored_video_from_is_ignored() {
            for (const v of ["same", "sameElseAny", "any"]) {
                setVal("videoFrom", v); wait(20)
                compare(shown(videoKeys), videoKeys, v)
            }
        }

        function test_d_order_hides_under_auto_quality() {
            const sel = find("videoRanking")
            compare(sel.rows().map((r) => r.label), ["Order", "Auto quality"])
            compare(sel.label, "Order")
            sel.rows()[1].act()
            compare(Settings.videoRanking, "auto")
            compare(sel.label, "Auto quality")
            wait(20)
            compare(shown(videoKeys), ["settings.videoArtwork", "settings.videoExtras", "settings.videoRanking",
                                       "settings.videoLong", "settings.videoQuality"])
            sel.rows()[0].act()
            compare(Settings.videoRanking, "order")
            wait(20)
            compare(shown(videoKeys), videoKeys)
        }

        function test_f_long_videos_flips() {
            const sel = find("videoLong")
            verify(sel !== null)
            compare(sel.rows().map((r) => r.label), ["Skip", "Map"])
            compare(sel.label, "Skip")
            sel.rows()[1].act()
            compare(Settings.videoLong, "map")
            compare(sel.label, "Map")
            sel.rows()[0].act()
            compare(Settings.videoLong, "skip")
            compare(sel.label, "Skip")
        }

        function test_e_video_order_chips_list_only_video_sources() {
            const chips = find("videoOrder")
            verify(chips !== null)
            compare(chips.ids, ["downloaded", "youtube", "niconico", "peertube"])
            compare(chips.names, ["Downloaded", "YouTube", "Niconico", "PeerTube"])
            setVal("videoOrder", ["vimeo", "youtube", "downloaded"]); wait(20)
            compare(find("videoOrder").ids, ["youtube", "downloaded", "niconico", "peertube"])
            find("videoOrder").moved(1, 0)
            compare(orderWrites, [["vimeo", "downloaded", "youtube", "niconico", "peertube"]])
            wait(20)
            compare(find("videoOrder").ids, ["downloaded", "youtube", "niconico", "peertube"])
        }
    
        function test_g_artwork_videos_flips() {
            const sel = find("videoArtwork")
            verify(sel !== null)
            compare(sel.rows().map((r) => r.label), ["Keep", "Replace"])
            compare(sel.label, "Replace")
            sel.rows()[0].act()
            compare(Settings.videoArtwork, "keep")
            compare(sel.label, "Keep")
            sel.rows()[1].act()
            compare(Settings.videoArtwork, "replace")
            compare(sel.label, "Replace")
        }

        function test_f_video_extras_flips() {
            const sel = find("videoExtras")
            verify(sel !== null)
            compare(sel.rows().map((r) => r.label), ["Skip", "Play"])
            compare(sel.label, "Skip")
            sel.rows()[1].act()
            compare(Settings.videoExtras, "play")
            compare(sel.label, "Play")
            sel.rows()[0].act()
            compare(Settings.videoExtras, "skip")
            compare(sel.label, "Skip")
        }
    }
}

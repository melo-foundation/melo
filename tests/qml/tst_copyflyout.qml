import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/sourcemenu.js" as SourceMenu

Item {
    id: root
    width: 400; height: 300

    readonly property var track: ({ id: "abc", title: "Song", artists: ["Band", "Guest"] })
    readonly property var other: ({ id: "def", title: "Other" })

    QtObject {
        id: sidecar
        property string kept: ""
        property bool hold: false
        property var fail: null
        property bool empty: false
        property bool lengths: true
        property var held: null
        property var calls: []
        property var more: []
        property var offered: []
        property var videos: []
        property string refuse: ""
        property bool holdFind: false
        property var finds: []
        property bool holdAct: false
        property var acts: []
        property var found: []
        property var linked: null
        property var videoLinked: null
        property var pictures: []
        property int pictureReads: 0
        property bool asking: false
        property var checkings: []
        property var asks: []
        property var waits: []
        property bool failWait: false
        function copies() {
            const cs = [
                { key: "youtube:abc", kind: "stream", source: "youtube", name: "YouTube",
                  title: "Song (Official Video)", artist: "Band", duration: 214,
                  quality: { codec: "opus", bitrate: 130, sampleRate: 48000, estimated: true } },
                { key: "downloaded:abc", kind: "file", source: "downloaded", name: "Downloaded",
                  title: "Song", artist: "Band, Guest", duration: 213,
                  quality: { codec: "flac", sampleRate: 44100, estimated: false } }
            ].concat(more).map((c) => Object.assign({}, c, { kept: c.key === kept }, lengths ? {} : { duration: 0 }))
            const ranked = cs.filter((c) => c.kept).concat(cs.filter((c) => !c.kept))
            if (fail) return fail
            return { ok: true, result: Object.assign({ copies: empty ? [] : ranked, offered: offered }, videos.length ? { videos: videos } : {}) }
        }
        function answer() { const cb = held; held = null; cb(copies()) }
        function answerFind(i, rows) { finds[i || 0]({ ok: true, result: { rows: rows === undefined ? found : rows } }) }
        function releaseAct() { const run = acts[0]; acts = acts.slice(1); run() }
        function releaseWait() { const run = waits[0]; waits = waits.slice(1); run() }
        function call(method, params, cb) {
            if (method === "song/pictures") { pictureReads++; cb({ ok: true, result: { pictures: pictures } }); return }
            const arg = method === "song/candidates" ? params.query
                      : params.copy === undefined ? params.track.id
                      : typeof params.copy === "string" ? params.copy : params.copy.source + ":" + params.copy.id
            calls = calls.concat([[method, arg]])
            if (holdAct && (method === "song/separate" || method === "song/link")) {
                acts = acts.concat([() => handle(method, params, cb)])
                return
            }
            handle(method, params, cb)
        }
        function handle(method, params, cb) {
            if (method === refuse) { cb({ ok: true, result: { ok: false } }); return }
            if (method === "song/keep") { kept = params.copy; cb({ ok: true, result: { ok: true } }); return }
            if (method === "song/separate") {
                const had = more.some((c) => c.key === params.copy)
                more = more.filter((c) => c.key !== params.copy)
                cb({ ok: true, result: { ok: had, songId: "song:x" } })
                return
            }
            if (method === "song/link") {
                linked = params.copy
                const key = params.copy.source + ":" + params.copy.id
                offered = offered.filter((o) => o.key !== key)
                more = more.concat([{ key: key, kind: "stream", source: params.copy.source, name: "SoundCloud", link: "user" }])
                cb({ ok: true, result: { ok: true } })
                return
            }
            if (method === "song/videoLink") {
                videoLinked = { source: params.source, id: params.id, title: params.title, duration: params.duration }
                videos = videos.concat([{ key: "link:" + params.source + ":" + params.id, source: params.source, name: "YouTube",
                                          title: params.title, duration: params.duration }])
                cb({ ok: true, result: { ok: true } })
                return
            }
            if (method === "song/candidates") {
                if (holdFind) { finds = finds.concat([cb]); return }
                cb({ ok: true, result: { rows: found } })
                return
            }
            asks = asks.concat([[params.ask === true, params.wait === true]])
            if (params.wait) { waits = waits.concat([() => cb(failWait ? { ok: false, error: "timeout" } : copies())]); return }
            if (hold) { held = cb; return }
            const r = copies()
            if (params.ask && r.ok) {
                r.result.asking = asking
                r.result.checking = asking ? checkings.map((s) => ({ source: s, name: s === "soundcloud" ? "SoundCloud" : s === "bandcamp" ? "Bandcamp" : s })) : []
            }
            cb(r)
        }
    }
    QtObject {
        id: player
        property var played: []
        property int dropped: 0
        function playFrom(t, key) { played = played.concat([[t.id, key]]) }
        property var shown: []
        function pictureFrom(t, key, keep) {
            shown = shown.concat([[t.id, key, keep]])
            if (keep) sidecar.pictures = sidecar.pictures.map((p) => Object.assign({}, p, { kept: p.key === key }))
        }
        function dropPrefetch() { dropped++ }
    }
    QtObject {
        id: library
        property var downloads: []
        function download(id, copy) { downloads = downloads.concat([[id, copy]]) }
    }
    CopyFlyout { id: fly; rpc: sidecar.call; player: player; library: library }

    function find(it, name, out) {
        if (it.objectName === name) out.push(it)
        for (let i = 0; i < it.children.length; i++) find(it.children[i], name, out)
        return out
    }

    TestCase {
        name: "CopyFlyout"
        when: windowShown
        function init() {
            sidecar.kept = ""; sidecar.fail = null; sidecar.empty = false; sidecar.hold = false; sidecar.held = null; sidecar.calls = []
            sidecar.lengths = true; sidecar.more = []; sidecar.offered = []; sidecar.refuse = ""; sidecar.holdFind = false; sidecar.finds = []
            sidecar.holdAct = false; sidecar.acts = []
            sidecar.found = []; sidecar.linked = null; sidecar.videoLinked = null; sidecar.videos = []
            sidecar.asking = false; sidecar.checkings = ["soundcloud"]; sidecar.asks = []; sidecar.waits = []; sidecar.failWait = false
            player.played = []; player.dropped = 0; player.shown = []
            sidecar.pictures = []; sidecar.pictureReads = 0
            library.downloads = []
        }
        function cleanup() { fly.close() }
        function open(count) {
            fly.openAt(root.Window.window, 20, 20, root.track, count)
            tryCompare(fly, "visible", true)
        }
        function rows() {
            const rs = root.find(fly.contentItem, "copyRow", [])
            if (rs.length > 1) tryVerify(() => rs[rs.length - 1].y > rs[0].y)
            return rs
        }
        function text(row, name) { return root.find(row, name, [])[0].text }
        function btn(row) { return root.find(row, "copyKeep", [])[0] }
        function one(name) { return root.find(fly.contentItem, name, [])[0] }
        function all(name) {
            const rs = root.find(fly.contentItem, name, []).filter((r) => r.visible)
            rs.sort((a, b) => a.y - b.y)
            return rs
        }
        function status() { return one("copyLoading") }
        readonly property var sc: ({ key: "soundcloud:1", kind: "stream", source: "soundcloud", name: "SoundCloud",
                                     quality: { codec: "opus", bitrate: 64 }, link: "likely" })
        readonly property var bc: ({ key: "bandcamp:2", kind: "stream", source: "bandcamp", name: "Bandcamp",
                                     quality: { codec: "mp3", bitrate: 320 }, link: "exact" })

        function test_rows_list_copies_with_quality() {
            open()
            const rs = rows()
            compare(rs.length, 2)
            compare(rs.map((r) => text(r, "copyName")), ["YouTube", "Downloaded"])
            compare(rs.map((r) => text(r, "copyQuality")), ["Opus ~130 kbps", "FLAC 44.1 kHz"])
            compare(rs.map((r) => btn(r).label), ["Prefer", "Prefer"])
            compare(sidecar.calls, [["song/copies", "abc"]])
        }

        function test_rows_show_title_artist_length() {
            sidecar.more = [{ key: "soundcloud:1", kind: "stream", source: "soundcloud", name: "SoundCloud", title: "song (remix)",
                              link: "likely" }]
            sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)",
                                 artist: "Band", duration: 3725 }]
            open()
            const rs = rows()
            compare(rs.map((r) => text(r, "copyTitle")), ["Song (Official Video)", "Song", "song (remix)"])
            compare(rs.map((r) => text(r, "copyArtist")), ["Band", "Band, Guest", ""])
            compare(rs.map((r) => text(r, "copyLength")), ["3:34", "3:33", ""])
            const o = all("offeredRow")[0]
            compare(text(o, "offeredTitle"), "Song (Live)")
            compare(text(o, "offeredArtist"), "Band")
            compare(text(o, "offeredLength"), "1:02:05")
            for (const r of rs) verify(root.find(r, "copyArtist", [])[0].visible)
        }

        function test_long_title_elides() {
            sidecar.more = [{ key: "soundcloud:1", kind: "stream", source: "soundcloud", name: "SoundCloud", duration: 200,
                              title: "Song (Extended Club Mix featuring Everyone Who Ever Sang It, Remastered 2024 Deluxe Edition)",
                              artist: "Band" }]
            open()
            const rs = rows()
            const t = root.find(rs[2], "copyTitle", [])[0]
            tryVerify(() => t.truncated)
            verify(t.visible && t.width > 0)
            const len = root.find(rs[2], "copyLength", [])[0]
            verify(t.mapToItem(rs[2], t.width, 0).x <= len.mapToItem(rs[2], 0, 0).x)
            verify(fly.width <= fly.room * 2 + Math.ceil(fly.maxW) + 1)
            const keep = btn(rs[2])
            verify(keep.mapToItem(rs[2], keep.width, 0).x <= rs[2].width)
        }

        function test_lengths_align() {
            sidecar.more = [{ key: "soundcloud:1", kind: "stream", source: "soundcloud", name: "SoundCloud", title: "Song",
                              artist: "Band", duration: 3725, link: "likely" }]
            sidecar.offered = [{ key: "bandcamp:9", source: "bandcamp", name: "Bandcamp", title: "Song", duration: 61 }]
            open()
            const ls = rows().map((r) => root.find(r, "copyLength", [])[0]).concat(all("offeredLength"))
            compare(ls.length, 4)
            const right = (l) => Math.round(l.mapToItem(fly.contentItem, l.width, 0).x)
            const ends = ls.map(right)
            compare(ends.filter((e) => e === ends[0]).length, 4)
            for (const l of ls) compare(l.horizontalAlignment, Text.AlignRight)
            const qs = rows().map((r) => root.find(r, "copyQuality", [])[0]).concat(all("offeredQuality"))
            const qx = qs.map((q) => Math.round(q.mapToItem(fly.contentItem, 0, 0).x))
            compare(qx.filter((x) => x === qx[0]).length, 4)
        }

        function test_no_lengths_leave_no_gap() {
            sidecar.more = [{ key: "soundcloud:1", kind: "stream", source: "soundcloud", name: "SoundCloud", title: "Song",
                              quality: { codec: "opus", bitrate: 64 } }]
            sidecar.lengths = false
            open()
            compare(fly.lenW, 0)
            compare(fly.tailW, fly.qualW)
        }

        function test_narrow_drops_artist_first() {
            open()
            const rs = rows()
            const a = root.find(rs[0], "copyArtist", [])[0], t = root.find(rs[0], "copyTitle", [])[0]
            tryVerify(() => a.visible)
            fly.width = fly.width - a.width - 40
            tryVerify(() => !a.visible)
            verify(t.visible)
            verify(t.width > 0)
        }

        function test_columns_fit_a_label_ramp_data() {
            return [{ tag: "rows", grid: false }, { tag: "grid", grid: true }]
        }
        function test_columns_fit_a_label_ramp(data) {
            const keep = { textCase: Theme.ts.textCase, typeRamp: Theme.ts.typeRamp, headerGrid: Theme.ts.headerGrid }
            Theme.ts.textCase = { labels: "upper", content: "upper" }
            Theme.ts.typeRamp = { label: { tracking: 0.8, weight: 700 } }
            Theme.ts.headerGrid = data.grid
            Theme.tsChanged()
            try {
                sidecar.more = [sc]
                sidecar.offered = [{ key: "bandcamp:9", source: "bandcamp", name: "SoundCloud", title: "Song (Live)", artist: "Band",
                                     duration: 61, quality: { codec: "opus", bitrate: 64 } }]
                open()
                const rs = rows().concat(all("offeredRow"))
                compare(rs.length, 4)
                wait(50)
                const capped = fly.width - 2 * fly.room >= Math.floor(fly.maxW)
                for (const r of rs) {
                    const kind = r.objectName === "copyRow" ? "copy" : "offered"
                    for (const f of capped ? ["Name", "Length", "Quality"] : ["Name", "Title", "Artist", "Length", "Quality"]) {
                        const t = root.find(r, kind + f, [])[0]
                        verify(!t.truncated, kind + f + " " + t.text + " is cut")
                        verify(t.implicitWidth <= t.width + 0.5, kind + f + " " + t.text + " overflows")
                    }
                    const q = root.find(r, kind + "Quality", [])[0], l = root.find(r, kind + "Link", [])[0]
                    if (l.text.length)
                        verify(l.mapToItem(r, 0, 0).x - q.mapToItem(r, q.width, 0).x >= Theme.gap(8) - 0.5, "no gap before " + l.text)
                    for (const b of root.find(r, "btnLabel", []).filter((b) => b.visible))
                        verify(!b.truncated, b.text + " is cut")
                }
            } finally {
                Theme.ts.textCase = keep.textCase; Theme.ts.typeRamp = keep.typeRamp; Theme.ts.headerGrid = keep.headerGrid
                Theme.tsChanged()
            }
        }

        function test_click_plays_this_time() {
            open()
            const rs = rows()
            mouseClick(rs[1], rs[1].width / 2, rs[1].height / 2)
            compare(player.played, [["abc", "downloaded:abc"]])
            verify(!fly.visible)
            compare(sidecar.calls, [["song/copies", "abc"]])
        }

        function test_play_control_plays_each_row_at_once() {
            sidecar.offered = [{ key: "youtube:def", source: "youtube", name: "YouTube", title: "Other", duration: 200 }]
            open()
            rows()
            const plays = all("copyPlay")
            compare(plays.length, 2)
            mouseClick(plays[1])
            compare(player.played, [["abc", "downloaded:abc"]])
            verify(fly.visible)
            const offer = all("offeredPlay")
            compare(offer.length, 1)
            mouseClick(offer[0])
            compare(player.played, [["abc", "downloaded:abc"], ["abc", "youtube:def"]])
            verify(fly.visible)
            compare(sidecar.calls, [["song/copies", "abc"]])
        }

        function test_download_control_downloads_its_copy() {
            sidecar.more = [Object.assign({}, sc, { download: true })]
            fly.openAt(root.Window.window, 20, 20, root.track, 3, true)
            tryCompare(fly, "visible", true)
            const rs = rows()
            compare(rs.length, 3)
            const dls = rs.map((r) => root.find(r, "copyDownload", [])[0])
            compare(dls.map((d) => d.visible), [false, false, true])
            const play = root.find(rs[2], "copyPlay", [])[0], name = root.find(rs[2], "copyName", [])[0]
            verify(dls[2].mapToItem(rs[2], 0, 0).x >= play.mapToItem(rs[2], play.width, 0).x)
            verify(name.mapToItem(rs[2], 0, 0).x >= dls[2].mapToItem(rs[2], dls[2].width, 0).x)
            const nameX = name.mapToItem(rs[2], 0, 0).x
            mouseClick(dls[2])
            compare(library.downloads, [["abc", "soundcloud:1"]])
            compare(player.played, [])
            tryVerify(() => !dls[2].visible)
            wait(50)
            compare(name.mapToItem(rs[2], 0, 0).x, nameX)
            verify(fly.visible)
        }

        function test_no_download_control_unless_the_track_can_download() {
            sidecar.more = [Object.assign({}, sc, { download: true })]
            open(3)
            const rs = rows()
            compare(rs.length, 3)
            compare(all("copyDownload").length, 0)
        }

        function test_keep_toggles_kept() {
            open()
            mouseClick(btn(rows()[1]))
            compare(sidecar.calls.slice(0, 2), [["song/copies", "abc"], ["song/keep", "downloaded:abc"]])
            compare(player.dropped, 1)
            tryVerify(() => rows().map((r) => btn(r).label).join() === "Prefer,Preferred")
            compare(player.played, [])
            verify(fly.visible)

            compare(rows().map((r) => text(r, "copyName")), ["YouTube", "Downloaded"])

            mouseClick(btn(rows()[1]))
            compare(sidecar.calls.filter((c) => c[0] === "song/keep"), [["song/keep", "downloaded:abc"], ["song/keep", ""]])
            compare(player.dropped, 2)
            tryVerify(() => rows().map((r) => btn(r).label).join() === "Prefer,Prefer")
            compare(rows().map((r) => text(r, "copyName")), ["YouTube", "Downloaded"])
        }

        function test_reopened_kept_first() {
            sidecar.kept = "downloaded:abc"
            open()
            compare(rows().map((r) => text(r, "copyName")), ["Downloaded", "YouTube"])
            compare(rows().map((r) => btn(r).label), ["Preferred", "Prefer"])
        }

        function test_error_row_says_what_went_wrong_data() {
            return [
                { tag: "no copy", error: "Lost has no copy to play", text: "No source can play this track." },
                { tag: "timeout", error: "timeout", text: "melo's backend didn't answer." },
                { tag: "unknown", error: "TypeError: x is undefined", text: "The copies didn't load." },
                { tag: "no track", error: "No track", text: "The copies didn't load." },
                { tag: "no line", error: undefined, text: "The copies didn't load." }
            ]
        }
        function test_error_row_says_what_went_wrong(data) {
            sidecar.fail = { ok: false, error: data.error }
            open()
            const wait = root.find(fly.contentItem, "copyLoading", [])[0]
            tryCompare(wait, "text", data.text)
            verify(wait.visible)
            compare(rows().length, 0)
        }

        function test_no_copies() {
            sidecar.empty = true
            open()
            const wait = root.find(fly.contentItem, "copyLoading", [])[0]
            tryCompare(wait, "text", "No copies")
            verify(wait.visible)
        }

        function test_opens_at_its_final_size() {
            sidecar.hold = true
            open(2)
            const h = fly.height
            sidecar.answer()
            tryCompare(root.find(fly.contentItem, "copyLoading", [])[0], "visible", false)
            compare(fly.height, h)
        }

        function test_a_linked_copy_that_sounds_different_says_so() {
            sidecar.more = [Object.assign({}, sc, { link: "user", sound: "different" }), Object.assign({}, bc, { link: "exact" })]
            open()
            const rs = rows()
            compare(rs.map((r) => text(r, "copyLink")), ["", "", "Linked  ·  Different sound", "Exact"])
            verify(root.find(rs[2], "copySeparate", [])[0].visible)
            const word = root.find(rs[2], "copyLink", [])[0]
            verify(word.width >= word.implicitWidth - 0.5, word.width + " " + word.implicitWidth)
        }

        function test_links_are_shown() {
            sidecar.more = [sc, bc]
            open()
            const rs = rows()
            compare(rs.length, 4)
            compare(rs.map((r) => text(r, "copyName")), ["YouTube", "Downloaded", "SoundCloud", "Bandcamp"])
            compare(rs.map((r) => text(r, "copyLink")), ["", "", "Likely", "Exact"])
            compare(rs.map((r) => root.find(r, "copySeparate", [])[0].visible), [false, false, true, true])
            compare(rs.map((r) => root.find(r, "copySeparate", [])[0].label), ["Separate", "Separate", "Separate", "Separate"])
            compare(rs.map((r) => btn(r).label), ["Prefer", "Prefer", "Prefer", "Prefer"])
            compare(one("copyLinkAnother").text, "Link another…")
            verify(one("copyLinkAnother").visible)
            verify(!status().visible)
        }

        function test_separate_calls_and_rereads() {
            sidecar.more = [sc]
            open()
            compare(rows().length, 3)
            sidecar.hold = true
            mouseClick(root.find(rows()[2], "copySeparate", [])[0])
            compare(sidecar.calls, [["song/copies", "abc"], ["song/separate", "soundcloud:1"], ["song/copies", "abc"]])
            compare(player.dropped, 1)
            compare(rows().length, 3)
            sidecar.answer()
            tryVerify(() => rows().length === 2)
            compare(rows().map((r) => text(r, "copyName")), ["YouTube", "Downloaded"])
            compare(player.played, [])
            verify(fly.visible)
        }

        function test_refused_separate_says_so() {
            sidecar.more = [sc]
            sidecar.refuse = "song/separate"
            open()
            mouseClick(root.find(rows()[2], "copySeparate", [])[0])
            tryCompare(status(), "text", "The copy wasn't separated.")
            verify(status().visible)
            compare(rows().length, 3)
            compare(player.dropped, 0)
            compare(sidecar.calls[sidecar.calls.length - 1], ["song/copies", "abc"])
        }

        function test_offered_row_links() {
            sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)",
                                 duration: 200, quality: { codec: "opus", bitrate: 64 } }]
            open()
            compare(rows().length, 2)
            const os = all("offeredRow")
            compare(os.length, 1)
            compare(text(os[0], "offeredName"), "SoundCloud")
            compare(text(os[0], "offeredQuality"), "Opus 64 kbps")
            compare(text(os[0], "offeredLink"), "Likely")
            const link = root.find(os[0], "offeredLinkButton", [])[0]
            compare(link.label, "Link")
            mouseClick(link)
            compare(sidecar.calls, [["song/copies", "abc"], ["song/link", "soundcloud:9"], ["song/copies", "abc"]])
            compare(sidecar.linked.title, "Song (Live)")
            compare(sidecar.linked.duration, 200)
            compare(player.dropped, 1)
            tryVerify(() => rows().length === 3)
            tryCompare(all("offeredRow"), "length", 0)
            compare(text(rows()[2], "copyName"), "SoundCloud")
            compare(text(rows()[2], "copyLink"), "Linked")
            verify(root.find(rows()[2], "copySeparate", [])[0].visible)
        }

        function test_linked_video_is_a_version() {
            sidecar.videos = [{ key: "link:youtube:mv1", source: "youtube", name: "YouTube", title: "Song (Official Music Video)",
                                duration: 260 }]
            open()
            compare(rows().length, 2)
            const vs = all("videoRow")
            compare(vs.length, 1)
            verify(vs[0].y > rows()[1].y)
            compare(text(vs[0], "videoName"), "YouTube")
            compare(text(vs[0], "videoTitle"), "Song (Official Music Video)")
            compare(text(vs[0], "videoLength"), "4:20")
            compare(text(vs[0], "videoKind"), "Music video")
            compare(root.find(vs[0], "copyKeep", []).length, 0)
            compare(root.find(vs[0], "copySeparate", []).length, 0)
            mouseClick(root.find(vs[0], "videoPlay", [])[0])
            compare(player.played, [["abc", "link:youtube:mv1"]])
            verify(fly.visible)
            mouseClick(vs[0], vs[0].width / 2, vs[0].height / 2)
            compare(player.played, [["abc", "link:youtube:mv1"], ["abc", "link:youtube:mv1"]])
            verify(!fly.visible)
        }

        function test_keyboard_plays_the_video_version() {
            sidecar.videos = [{ key: "link:youtube:mv1", source: "youtube", name: "YouTube", title: "Song (Official Music Video)" }]
            open()
            rows()
            keyClick(Qt.Key_Down); keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(player.played, [["abc", "link:youtube:mv1"]])
        }

        function test_array_like_lists_show() {
            const seq = (a) => { const o = { length: a.length }; a.forEach((x, i) => { o[i] = x }); return o }
            sidecar.offered = seq([{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)", duration: 200 }])
            sidecar.found = seq([{ source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 }])
            open()
            rows()
            tryCompare(all("offeredRow"), "length", 1)
            mouseClick(one("copyLinkAnother"))
            one("copySearchField").accepted()
            tryVerify(() => all("candidateRow").length === 1)
        }

        function test_suggestion_reads_suggested() {
            sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)", duration: 200 },
                               { key: "youtube:def", source: "youtube", name: "YouTube", title: "Other", duration: 200, suggested: true }]
            open()
            rows()
            const os = all("offeredRow")
            compare(os.map((o) => text(o, "offeredLink")), ["Likely", "Suggested"])
        }

        function test_link_another_searches_and_links() {
            sidecar.found = [
                { source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 },
                { source: "soundcloud", name: "SoundCloud", id: "77", title: "Song (Remaster)", artists: ["Band"],
                  duration: 201, pageUrl: "https://soundcloud.com/band/song", privateLink: true }
            ]
            sidecar.holdFind = true
            open()
            rows()
            const more = one("copyLinkAnother")
            mouseClick(more)
            const field = one("copySearchField")
            tryCompare(field, "visible", true)
            compare(field.text, "Band Song")
            tryCompare(field, "activeFocus", true)
            field.text = "Band Song live"
            field.accepted()
            compare(sidecar.calls[sidecar.calls.length - 1], ["song/candidates", "Band Song live"])
            tryCompare(status(), "text", "loading…")
            verify(status().visible)
            compare(all("candidateRow").length, 0)

            sidecar.answerFind()
            tryVerify(() => all("candidateRow").length === 2)
            verify(!status().visible)
            const cs = all("candidateRow")
            compare(cs.map((r) => text(r, "candidateName")), ["YouTube", "SoundCloud"])
            compare(cs.map((r) => text(r, "candidateTitle")), ["Song", "Song (Remaster)"])
            compare(cs.map((r) => text(r, "candidateDuration")), ["3:20", "3:21"])
            compare(cs.map((r) => root.find(r, "candidateLink", [])[0].label), ["Link", "Link"])

            mouseClick(root.find(cs[1], "candidateLink", [])[0])
            compare(sidecar.calls.slice(-2), [["song/link", "soundcloud:77"], ["song/copies", "abc"]])
            compare(sidecar.linked.source, "soundcloud")
            compare(sidecar.linked.id, "77")
            compare(sidecar.linked.title, "Song (Remaster)")
            compare(sidecar.linked.artists, ["Band"])
            compare(sidecar.linked.pageUrl, "https://soundcloud.com/band/song")
            compare(sidecar.linked.privateLink, true)
            compare(player.dropped, 1)
            tryVerify(() => rows().length === 3)
            compare(text(rows()[2], "copyLink"), "Linked")
            compare(all("candidateRow").map((r) => text(r, "candidateName")), ["YouTube"])
        }

        function test_link_another_links_a_music_video() {
            sidecar.found = [{ source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 },
                             { source: "youtube", name: "YouTube", id: "omv00000001", title: "Song (Official Video)", artists: ["Band"],
                               duration: 230, musicVideo: true }]
            open()
            rows()
            mouseClick(one("copyLinkAnother"))
            one("copySearchField").accepted()
            tryVerify(() => all("candidateRow").length === 2)
            const cs = all("candidateRow")
            compare(cs.map((r) => text(r, "candidateKind")), ["", "Music video"])
            mouseClick(root.find(cs[1], "candidateLink", [])[0])
            compare(sidecar.calls.slice(-2), [["song/videoLink", "abc"], ["song/copies", "abc"]])
            compare(sidecar.videoLinked, { source: "youtube", id: "omv00000001", title: "Song (Official Video)", duration: 230 })
            compare(sidecar.linked, null)
            tryVerify(() => all("videoRow").length === 1)
            compare(rows().length, 2)
            compare(all("candidateRow").map((r) => text(r, "candidateTitle")), ["Song"])
        }

        readonly property var mv: ({ key: "link:youtube:mv1", source: "youtube", name: "YouTube", title: "Song (Official Music Video)" })
        readonly property var twoPictures: [
            { key: "link:youtube:mv1", kind: "link", source: "youtube", name: "Song (Official Music Video)", recording: "other", kept: false },
            { key: "youtube:abc", kind: "copy", source: "youtube", name: "Song", recording: "same", kept: false, artwork: true }]
        function options() {
            const get = () => root.find(all("pictureRow")[0], "pictureOption", []).filter((b) => b.visible)
            tryVerify(() => { const bs = get(); return bs.length > 0 && new Set(bs.map((b) => b.x)).size === bs.length })
            const bs = get()
            bs.sort((a, b) => a.x - b.x)
            return bs
        }

        function test_play_video_from_lists_the_pictures() {
            sidecar.videos = [mv]
            sidecar.pictures = twoPictures
            open()
            rows()
            tryCompare(all("pictureRow"), "length", 1)
            const r = all("pictureRow")[0]
            compare(text(r, "pictureLabel"), "Play video from")
            verify(r.y > all("videoRow")[0].y)
            verify(r.y < one("linkAnotherRow").y)
            compare(options().map((b) => b.label), ["Auto", "Music video", "Artwork"])
            compare(options().map((b) => b.active), [true, false, false])
            compare(sidecar.pictureReads, 1)
        }

        function test_play_video_from_keeps_a_pick() {
            sidecar.videos = [mv]
            sidecar.pictures = twoPictures
            open()
            rows()
            tryCompare(all("pictureRow"), "length", 1)
            mouseClick(options()[2])
            compare(player.shown, [["abc", "youtube:abc", true]])
            tryVerify(() => options()[2].active && !options()[0].active)
            verify(fly.visible)
            mouseClick(options()[0])
            compare(player.shown[1], ["abc", "", true])
            tryVerify(() => options()[0].active && !options()[2].active)
        }

        function test_play_video_from_shows_the_kept_one() {
            sidecar.pictures = twoPictures.map((p) => Object.assign({}, p, { kept: p.artwork === true }))
            open()
            rows()
            tryCompare(all("pictureRow"), "length", 1)
            compare(options().map((b) => b.active), [false, false, true])
        }

        function test_play_video_from_needs_two_pictures() {
            sidecar.pictures = [twoPictures[1], Object.assign({}, twoPictures[0], { state: "unmatched" })]
            open()
            rows()
            tryCompare(sidecar, "pictureReads", 1)
            compare(all("pictureRow").length, 0)
        }

        function test_play_video_from_names_each_kind() {
            sidecar.more = [{ key: "vimeo:v1", kind: "stream", source: "vimeo", name: "Vimeo", link: "likely" }]
            sidecar.pictures = [
                { key: "downloaded:abc", kind: "file", source: "downloaded", name: "Song", recording: "same", kept: false },
                { key: "file:/v/a.mkv", kind: "file", source: "file", name: "a.mkv", recording: "other", kept: false },
                { key: "vimeo:v1", kind: "copy", source: "vimeo", name: "Song", recording: "same", kept: false },
                { key: "link:youtube:mv1", kind: "link", source: "youtube", name: "MV", recording: "other", kept: false },
                { key: "link:youtube:mv2", kind: "link", source: "youtube", name: "MV 2", recording: "other", kept: false }]
            open()
            rows()
            tryCompare(all("pictureRow"), "length", 1)
            compare(options().map((b) => b.label), ["Auto", "Download", "File", "Vimeo", "Music video", "Music video 2"])
        }

        function test_keyboard_picks_a_picture() {
            sidecar.pictures = twoPictures
            open()
            rows()
            tryCompare(all("pictureRow"), "length", 1)
            for (let i = 0; i < 5; i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(player.shown, [["abc", "youtube:abc", true]])
        }

        function test_link_another_no_results() {
            open()
            rows()
            mouseClick(one("copyLinkAnother"))
            one("copySearchField").accepted()
            tryCompare(status(), "text", "No results")
            verify(status().visible)
        }

        function test_versions_entry_shows_with_one_copy_when_merge_is_on() {
            verify(SourceMenu.versionsShown(root.track, 1, "likely"))
            verify(SourceMenu.versionsShown(root.track, 1, "exact"))
            verify(!SourceMenu.versionsShown(root.track, 1, "off"))
            verify(SourceMenu.versionsShown(root.track, 2, "off"))
            verify(!SourceMenu.versionsShown({ id: "nocopy:x" }, 0, "likely"))
            verify(!SourceMenu.versionsShown({ id: "abc", playable: false }, 0, "likely"))
        }

        function activate() {
            fly.requestActivate()
            tryCompare(fly, "active", true)
        }
        function stop() { const st = fly.stops[fly.current]; return st ? st.kind + st.i : "" }
        function test_keyboard_searches_and_links() {
            sidecar.more = [sc]
            sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)", duration: 200 }]
            sidecar.found = [
                { source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 },
                { source: "soundcloud", name: "SoundCloud", id: "77", title: "Song (Remaster)", artists: ["Band"], duration: 201 }
            ]
            open()
            rows()
            activate()
            const path = []
            for (let i = 0; i < 6; i++) { keyClick(Qt.Key_Down); path.push(stop()) }
            compare(path, ["copy0", "copy1", "copy2", "separate2", "offered0", "more0"])
            verify(one("linkAnotherRow").lit)
            verify(!rows()[2].lit)
            keyClick(Qt.Key_Return)
            const field = one("copySearchField")
            tryCompare(field, "activeFocus", true)
            compare(field.text, "Band Song")
            keyClick(Qt.Key_Return)
            tryVerify(() => all("candidateRow").length === 2)
            keyClick(Qt.Key_Down)
            compare(stop(), "candidate0")
            verify(all("candidateRow")[0].lit)
            verify(!field.activeFocus)
            keyClick(Qt.Key_Up)
            compare(stop(), "more0")
            tryCompare(field, "activeFocus", true)
            keyClick(Qt.Key_Tab)
            compare(stop(), "candidate0")
            keyClick(Qt.Key_Down)
            compare(stop(), "candidate1")
            keyClick(Qt.Key_Return)
            compare(sidecar.calls.slice(-2), [["song/link", "soundcloud:77"], ["song/copies", "abc"]])
            compare(player.dropped, 1)
        }

        function test_keyboard_separates() {
            sidecar.more = [sc]
            open()
            rows()
            activate()
            for (let i = 0; i < 4; i++) keyClick(Qt.Key_Down)
            compare(stop(), "separate2")
            tryCompare(root.find(rows()[2], "copySeparate", [])[0], "activeFocus", true)
            keyClick(Qt.Key_Return)
            compare(sidecar.calls.slice(-2), [["song/separate", "soundcloud:1"], ["song/copies", "abc"]])
            tryVerify(() => rows().length === 2)
            compare(stop(), "copy1")
            verify(rows()[1].lit)
        }

        function test_keyboard_link_keeps_the_keys() {
            sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song (Live)", duration: 200 }]
            sidecar.found = [
                { source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 },
                { source: "soundcloud", name: "SoundCloud", id: "77", title: "Song (Remaster)", artists: ["Band"], duration: 201 }
            ]
            open()
            rows()
            activate()
            for (let i = 0; i < 3; i++) keyClick(Qt.Key_Down)
            compare(stop(), "offered0")
            keyClick(Qt.Key_Return)
            tryVerify(() => rows().length === 3)
            compare(fly.stops[fly.current].key, "soundcloud:9")
            compare(stop(), "copy2")
            for (let i = 0; i < 2; i++) keyClick(Qt.Key_Down)
            compare(stop(), "more0")
            keyClick(Qt.Key_Return)
            tryCompare(one("copySearchField"), "activeFocus", true)
            keyClick(Qt.Key_Return)
            tryVerify(() => all("candidateRow").length === 2)
            keyClick(Qt.Key_Down)
            compare(stop(), "candidate0")
            keyClick(Qt.Key_Return)
            tryVerify(() => rows().length === 4)
            compare(stop(), "candidate0")
            compare(fly.stops[fly.current].key, "soundcloud:77")
            keyClick(Qt.Key_Return)
            tryVerify(() => rows().length === 5)
            compare(fly.stops[fly.current].kind, "copy")
            compare(fly.stops[fly.current].key, "soundcloud:77")
            verify(rows()[4].lit)
        }

        function test_busy_until_its_own_reread() {
            sidecar.more = [sc]
            sidecar.holdAct = true
            open()
            const sep = () => root.find(rows()[2], "copySeparate", [])[0]
            mouseClick(sep())
            mouseClick(btn(rows()[0]))
            tryCompare(sidecar, "kept", "youtube:abc")
            tryVerify(() => sidecar.calls.filter((c) => c[0] === "song/copies").length === 2)
            mouseClick(sep())
            compare(sidecar.calls.filter((c) => c[0] === "song/separate").length, 1)
            sidecar.releaseAct()
            tryVerify(() => rows().length === 2)
            verify(!fly.busy)
        }

        function test_double_separate_sends_once() {
            sidecar.more = [sc]
            open()
            sidecar.hold = true
            const sep = root.find(rows()[2], "copySeparate", [])[0]
            mouseClick(sep)
            mouseClick(sep)
            compare(sidecar.calls.filter((c) => c[0] === "song/separate").length, 1)
            sidecar.answer()
            tryVerify(() => rows().length === 2)
            compare(status().text, "")
            verify(!status().visible)
        }

        function test_late_answer_after_reopen_is_dropped() {
            sidecar.more = [sc]
            sidecar.holdAct = true
            open()
            mouseClick(root.find(rows()[2], "copySeparate", [])[0])
            fly.close()
            fly.openAt(root.Window.window, 20, 20, root.other, 2)
            tryCompare(fly, "visible", true)
            const before = sidecar.calls.length
            sidecar.refuse = "song/separate"
            sidecar.releaseAct()
            compare(sidecar.calls.length, before)
            verify(status().text !== "The copy wasn't separated.")
            compare(rows().length, 3)
        }

        function test_linked_result_never_comes_back() {
            sidecar.found = [
                { source: "youtube", name: "YouTube", id: "vid00000001", title: "Song", artists: ["Band"], duration: 200 },
                { source: "soundcloud", name: "SoundCloud", id: "77", title: "Song (Remaster)", artists: ["Band"], duration: 201 }
            ]
            open()
            rows()
            mouseClick(one("copyLinkAnother"))
            sidecar.holdFind = true
            one("copySearchField").accepted()
            sidecar.answerFind(0)
            tryVerify(() => all("candidateRow").length === 2)
            one("copySearchField").accepted()
            mouseClick(root.find(all("candidateRow")[1], "candidateLink", [])[0])
            tryVerify(() => rows().length === 3)
            sidecar.answerFind(1)
            tryVerify(() => !fly.finding)
            compare(all("candidateRow").map((r) => text(r, "candidateName")), ["YouTube"])
        }

        function test_stale_search_answers_are_dropped() {
            open()
            rows()
            mouseClick(one("copyLinkAnother"))
            sidecar.holdFind = true
            const field = one("copySearchField")
            field.accepted()
            field.text = "Band Song live"
            field.accepted()
            sidecar.answerFind(1, [{ source: "youtube", name: "YouTube", id: "vid00000002", title: "Live", artists: [], duration: 10 }])
            tryVerify(() => all("candidateRow").length === 1)
            sidecar.answerFind(0, [{ source: "youtube", name: "YouTube", id: "vid00000003", title: "Old", artists: [], duration: 10 },
                                   { source: "youtube", name: "YouTube", id: "vid00000004", title: "Older", artists: [], duration: 10 }])
            compare(all("candidateRow").map((r) => text(r, "candidateTitle")), ["Live"])

            field.accepted()
            fly.close()
            sidecar.answerFind(2, [{ source: "youtube", name: "YouTube", id: "vid00000005", title: "Late", artists: [], duration: 10 }])
            open()
            rows()
            compare(all("candidateRow").length, 0)
            verify(!fly.searching)
            verify(!status().visible)
        }

        function test_loading_then_rows() {
            sidecar.hold = true
            open()
            compare(rows().length, 0)
            const wait = root.find(fly.contentItem, "copyLoading", [])[0]
            verify(wait.visible)
            compare(wait.text, "loading…")
            sidecar.answer()
            tryCompare(wait, "visible", false)
            compare(rows().length, 2)
        }

        function checkings() { return all("copyChecking") }
        function seeking() { return one("copyChecking") }
        function verifyChecking(row, name) {
            verify(row.visible)
            compare(text(row, "checkingName"), name)
            compare(text(row, "checkingState"), "Checking…")
            compare(root.find(row, "skeletonGround", []).length, 0, "no skeleton")
            compare(root.find(row, "copyKeep", []).length + root.find(row, "copyPlay", []).length, 0, "no control")
        }

        function test_asks_on_open_then_rereads() {
            sidecar.asking = true
            open()
            const before = rows()
            compare(before.map((r) => text(r, "copyName")), ["YouTube", "Downloaded"])
            const ys = before.map((r) => r.y)
            compare(sidecar.asks, [[true, false], [false, true]])
            tryVerify(() => seeking().visible)
            verifyChecking(seeking(), "SoundCloud")
            compare(checkings().length, 1)
            verify(!status().visible)
            tryVerify(() => seeking().y > before[1].y)
            const h = fly.height
            sidecar.more = [sc]
            sidecar.releaseWait()
            tryVerify(() => rows().length === 3)
            compare(rows().map((r) => text(r, "copyName")), ["YouTube", "Downloaded", "SoundCloud"])
            compare(rows().slice(0, 2).map((r) => r.y), ys)
            tryVerify(() => checkings().length === 0)
            verify(!status().visible)
            compare(fly.height, h)
        }


        function test_two_sources_asked_list_two_rows() {
            sidecar.asking = true
            sidecar.checkings = ["soundcloud", "bandcamp"]
            open()
            rows()
            tryVerify(() => checkings().length === 2)
            verifyChecking(checkings()[0], "SoundCloud")
            verifyChecking(checkings()[1], "Bandcamp")
            const h = fly.height, step = checkings()[0].height
            sidecar.releaseWait()
            tryCompare(fly, "height", h - 2 * step)
            tryVerify(() => checkings().length === 0)
        }

        function test_checking_row_is_placed_as_a_copy_row() {
            sidecar.asking = true
            open()
            const real = rows()[0]
            tryVerify(() => seeking().visible)
            waitForRendering(fly.contentItem)
            const at = (it) => it.mapToItem(fly.contentItem, 0, 0)
            const name = root.find(seeking(), "checkingName", [])[0], rn = root.find(real, "copyName", [])[0]
            fuzzyCompare(at(name).x, at(rn).x, 0.5, "name x")
            fuzzyCompare(name.width, rn.width, 0.5, "name width")
            const state = root.find(seeking(), "checkingState", [])[0]
            fuzzyCompare(at(state).x, at(rn).x + rn.width + Theme.gap(10), 0.5, "Checking… x")
            compare(state.width > 0, true)
            sidecar.releaseWait()
        }

        function test_ask_finding_nothing_leaves_the_list() {
            sidecar.asking = true
            open()
            const ys = rows().map((r) => r.y)
            tryVerify(() => seeking().visible)
            waitForRendering(fly.contentItem)
            const h = fly.height, step = seeking().height
            sidecar.releaseWait()
            tryVerify(() => checkings().length === 0)
            tryCompare(fly, "height", h - step)
            compare(rows().map((r) => r.y), ys)
            verify(!status().visible)
        }

        function test_a_copy_mid_ask_takes_the_slot() {
            sidecar.asking = true
            open()
            rows()
            const la = one("linkAnotherRow")
            tryVerify(() => seeking().visible)
            tryVerify(() => la.y > seeking().y)
            const y0 = la.y
            sidecar.more = [sc]
            mouseClick(btn(rows()[0]))
            tryVerify(() => rows().length === 3)
            wait(50)
            compare(la.y, y0, "mid-ask copy")
            verify(checkings().length === 0)
            sidecar.releaseWait()
            wait(50)
            compare(la.y, y0, "after the ask")
        }

        function test_no_copies_found_takes_the_slot() {
            sidecar.asking = true
            sidecar.empty = true
            open()
            tryVerify(() => seeking().visible)
            waitForRendering(fly.contentItem)
            const y0 = seeking().mapToItem(fly.contentItem, 0, 0).y, h = fly.height
            sidecar.releaseWait()
            tryVerify(() => checkings().length === 0)
            tryCompare(status(), "text", "No copies")
            verify(status().visible)
            waitForRendering(fly.contentItem)
            compare(status().parent.mapToItem(fly.contentItem, 0, 0).y, y0)
            compare(fly.height, h)
        }

        function test_link_another_stays_when_a_copy_is_found_data() {
            return [{ tag: "merged" }, { tag: "offered" }]
        }
        function test_link_another_stays_when_a_copy_is_found(data) {
            sidecar.asking = true
            open()
            rows()
            const la = one("linkAnotherRow")
            tryVerify(() => seeking().visible)
            tryVerify(() => la.y > seeking().y)
            waitForRendering(fly.contentItem)
            const y0 = la.y, slotY = seeking().y
            if (data.tag === "merged") sidecar.more = [sc]
            else sidecar.offered = [{ key: "soundcloud:9", source: "soundcloud", name: "SoundCloud", title: "Song" }]
            sidecar.releaseWait()
            tryVerify(() => checkings().length === 0)
            tryCompare(la, "y", y0)
            wait(50)
            compare(la.y, y0)
            const found = data.tag === "merged" ? rows()[2] : all("offeredRow")[0]
            compare(found.y, slotY)
        }

        function test_no_ask_no_loading_row() {
            open()
            compare(rows().length, 2)
            verify(!status().visible)
            compare(checkings().length, 0)
            compare(sidecar.asks, [[true, false]])
        }

        function test_loading_until_the_ask_answers() {
            sidecar.asking = true
            open()
            rows()
            mouseClick(btn(rows()[0]))
            tryCompare(sidecar, "kept", "youtube:abc")
            tryVerify(() => sidecar.asks.length === 3)
            verify(seeking().visible)
            sidecar.releaseWait()
            tryVerify(() => checkings().length === 0)
        }

        function test_closed_while_asking_hides_the_checking_rows() {
            sidecar.asking = true
            open()
            rows()
            tryVerify(() => seeking().visible)
            fly.close()
            tryVerify(() => checkings().length === 0)
            sidecar.releaseWait()
        }

        function test_failed_wait_reads_again() {
            sidecar.asking = true
            sidecar.failWait = true
            open()
            rows()
            sidecar.more = [sc]
            sidecar.releaseWait()
            tryVerify(() => rows().length === 3)
            compare(sidecar.asks, [[true, false], [false, true], [false, false]])
            verify(!status().visible)
        }

        function test_ask_after_close_is_dropped() {
            sidecar.asking = true
            open()
            rows()
            fly.close()
            sidecar.asking = false
            open()
            rows()
            sidecar.more = [sc]
            sidecar.releaseWait()
            compare(rows().length, 2)
            verify(!status().visible)
        }
    }
}

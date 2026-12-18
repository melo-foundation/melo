import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/editor"
import "../../src/qml/components/editor/songeditor.js" as SE
import "../../src/qml/components/errortext.js" as ErrorText

Item {
    width: 480; height: 560

    readonly property var facts: ({
        trackId: "a", songId: "song:a",
        fields: [
            { field: "title", shown: { value: "Yoru ni Kakeru", origin: "ytmusic" }, auto: { value: "Yoru ni Kakeru", origin: "ytmusic" }, chosen: null, custom: null,
              sources: [{ origin: "ytmusic", values: [{ id: 1, value: "Yoru ni Kakeru", via: "own", copy: "youtube:a", held: false }] },
                        { origin: "deezer", values: [{ id: 2, value: "夜に駆ける", via: "lookup", copy: "youtube:a", held: false }] }] },
            { field: "artist", shown: { value: "YOASOBI", origin: "ytmusic" }, auto: { value: "YOASOBI", origin: "ytmusic" }, chosen: null, custom: null,
              sources: [{ origin: "ytmusic", values: [{ id: 3, value: "YOASOBI", via: "own", copy: "youtube:a", held: false }] }] },
            { field: "album", shown: { value: "THE BOOK", origin: "user" }, auto: { value: "Single", origin: "deezer" }, chosen: 9, custom: { id: 9, value: "THE BOOK" },
              sources: [{ origin: "deezer", values: [{ id: 4, value: "Single", via: "lookup", copy: "youtube:a", held: false }] }] },
            { field: "year", shown: null, auto: null, chosen: null, custom: null, sources: [] },
        ],
        names: { title: [{ value: "夜に駆ける", kind: "original", lang: "ja", origin: "ytm" },
                         { value: "Yoru ni Kakeru", kind: "romanization", lang: "ja-Latn", origin: "mb" },
                         { value: "Racing into the Night", kind: "translation", lang: "en", origin: "mb" }],
                 artist: [], album: [] },
        keys: [{ kind: "isrc", value: "JPP301900427", how: "declared", copy: "youtube:a", source: "youtube" }],
        copies: [{ key: "youtube:a", source: "youtube", title: "YOASOBI - Yoru ni Kakeru", link: "own", why: [], url: "" },
                 { key: "nullbeat:nb:1", source: "nullbeat", title: "Racing into the Night", link: "key", why: ["isrc shared", "title equal"],
                   url: "https://nullbeat.example/track/1" }],
    })

    QtObject {
        id: sidecar
        signal notified(string method, var params)
        property var copiesNow: null
        property var calls: []
        property var lookupAnswer: ({ ok: true, found: true })
        property string artUrl: ""
        function factsNow() {
            if (copiesNow) return Object.assign({}, facts, { copies: copiesNow })
            if (!artUrl) return facts
            const art = { field: "art", shown: { value: artUrl, origin: "deezer" }, auto: { value: artUrl, origin: "deezer" }, chosen: null, custom: null,
                          sources: [{ origin: "deezer", values: [{ id: 7, value: artUrl, via: "lookup", copy: "youtube:a", held: false }] }] }
            return Object.assign({}, facts, { fields: facts.fields.concat([art]) })
        }
        property var answers: ({})
        function rpc(method, params, cb) {
            calls = calls.concat([[method, params]])
            if (answers[method]) { cb(answers[method]); return }
            if (method === "metadata/get") cb({ ok: true, result: { id: "a", title: "YOASOBI - Yoru ni Kakeru", channel: "YOASOBI", source: "youtube" } })
            else if (method === "song/facts") cb({ ok: true, result: factsNow() })
            else if (method === "song/lookup") cb({ ok: true, result: lookupAnswer })
            else cb({ ok: true, result: { ok: true } })
        }
        function writes() { return calls.filter((c) => c[0] !== "metadata/get" && c[0] !== "song/facts" && c[0] !== "song/lookup") }
    }

    QtObject {
        id: player
        property var calls: []
        signal videoChecked(string id, string key, string state, string error)
        function checkVideo(track, key) { calls = calls.concat([["checkVideo", track.id, key]]) }
        function pictureFrom(track, key, keep) { calls = calls.concat([["pictureFrom", track.id, key, keep]]) }
        function dropPrefetch() { calls = calls.concat([["dropPrefetch"]]) }
    }

    SongEditor { id: editor; player: player }

    TestCase {
        name: "SongEditor"
        when: windowShown

        function init() { sidecar.calls = []; sidecar.answers = {}; sidecar.copiesNow = null; player.calls = []; sidecar.lookupAnswer = { ok: true, found: true }; sidecar.artUrl = ""; editor.openFor("a") }
        function cleanup() { editor.visible = false }
        function find(o, name) {
            if (o.objectName === name) return o
            for (const c of (o.children || [])) { const f = find(c, name); if (f) return f }
            if (o.contentItem && o.contentItem !== o) return find(o.contentItem, name)
            return null
        }

        function test_link_never_wraps_a_foreign_id_in_youtube() {
            for (const t of [{ id: "sc:2457299583" }, { id: "nb:al-1f2e3d", source: "youtube" }, { id: "myplugin:track/1", source: "" },
                             { id: "local-7", youtubeId: "sc:2457299583" }]) {
                sidecar.answers = { "metadata/get": { ok: true, result: Object.assign({ title: "Song" }, t) } }
                editor.openFor(t.id)
                compare(editor.fLink, "", t.id)
            }
            sidecar.answers = { "metadata/get": { ok: true, result: { id: "LjfzUTVhlX8", title: "Song", source: "youtube" } } }
            editor.openFor("LjfzUTVhlX8")
            compare(editor.fLink, "https://www.youtube.com/watch?v=LjfzUTVhlX8")
        }

        function artOpened(url) {
            sidecar.artUrl = url
            editor.openFor("a")
            editor.tab = "artwork"
            return find(editor.contentItem, "artSkeleton")
        }
        function test_the_art_shows_a_skeleton_until_it_loads() {
            const skel = artOpened(Qt.resolvedUrl("../fixtures/tile-960x600.png"))
            const pic = find(editor.contentItem, "artPicture")
            verify(skel !== null)
            compare(skel.picture, pic)
            compare(pic.status, Image.Loading)
            verify(skel.shimmer)
            verify(skel.shown)
            tryCompare(pic, "status", Image.Ready)
            verify(!skel.shimmer)
            verify(!skel.shown)
            verify(!skel.moving)
            verify(skel.everShown)
            const shader = find(skel, "skeletonPictureShader")
            verify(shader === null || shader.visible)
        }
        function test_a_picture_that_fails_leaves_the_still_ground() {
            const skel = artOpened(Qt.resolvedUrl("../fixtures/no-such-picture.png"))
            const pic = find(editor.contentItem, "artPicture")
            tryCompare(pic, "status", Image.Error)
            verify(!skel.shimmer)
            verify(!skel.moving)
            verify(skel.needed)
        }
        function test_switching_from_shows_the_skeleton_again() {
            const skel = artOpened(Qt.resolvedUrl("../fixtures/tile-960x600.png"))
            const pic = find(editor.contentItem, "artPicture")
            tryCompare(pic, "status", Image.Ready)
            verify(!skel.shimmer)
            sidecar.artUrl = Qt.resolvedUrl("../fixtures/tile-960x600.png") + "?other"
            editor.openFor("a")
            editor.tab = "artwork"
            compare(pic.status, Image.Loading)
            verify(skel.shimmer)
            verify(skel.shown)
            tryCompare(pic, "status", Image.Ready)
            verify(!skel.shimmer)
            verify(!skel.shown)
        }

        function test_each_tab_opens_and_shows_the_song() {
            for (const tab of ["names", "release", "artwork", "identifiers", "copies", "sound"]) {
                editor.tab = tab
                const page = find(editor.contentItem, "songPage_" + tab)
                verify(page !== null, tab)
                verify(page.visible, tab)
            }
            editor.tab = "names"
            compare(find(editor.contentItem, "box_title").text, "Yoru ni Kakeru")
            compare(find(editor.contentItem, "from_title").label, "YouTube Music")
            compare(find(editor.contentItem, "box_album").text, "THE BOOK")
            compare(find(editor.contentItem, "from_album").label, "Custom")
            compare(find(editor.contentItem, "from_year").label, "None")
        }

        function test_ok_with_nothing_changed_writes_nothing() {
            editor.ok()
            compare(sidecar.writes(), [])
            verify(!editor.visible)
        }

        function test_cancel_writes_nothing() {
            editor.pick("title", { pick: 2 })
            editor.type("artist", "Ayase")
            editor.cancel()
            compare(sidecar.writes(), [])
        }

        function test_a_pick_a_typed_value_and_a_removed_key_are_written_on_ok() {
            editor.pick("title", { pick: 2 })
            compare(find(editor.contentItem, "box_title").text, "夜に駆ける")
            compare(find(editor.contentItem, "from_title").label, "Deezer")
            editor.type("year", "2019")
            compare(find(editor.contentItem, "from_year").label, "Custom")
            editor.draft = SE.dropKey(editor.draft, "isrc", "JPP301900427")
            editor.ok()
            compare(sidecar.writes(), [
                ["song/choose", { trackId: "a", field: "title", claim: 2 }],
                ["song/claim", { trackId: "a", field: "year", value: "2019" }],
                ["song/dropKey", { trackId: "a", kind: "isrc", value: "JPP301900427" }]])
        }

        function test_typing_in_the_box_makes_the_field_custom() {
            const box = find(editor.contentItem, "box_artist")
            box.forceActiveFocus()
            box.selectAll()
            keyClick(Qt.Key_A); keyClick(Qt.Key_Y)
            compare(find(editor.contentItem, "from_artist").label, "Custom")
            editor.ok()
            compare(sidecar.writes(), [["song/claim", { trackId: "a", field: "artist", value: "ay" }]])
        }

        function test_a_box_left_empty_shows_what_it_showed() {
            editor.type("artist", "")
            editor.typed("artist")
            compare(find(editor.contentItem, "box_artist").text, "YOASOBI")
            editor.ok()
            compare(sidecar.writes(), [])
        }

        function test_the_chooser_lists_each_source_under_its_name() {
            const rows = SE.menuRows(facts, {}, "title")
            compare(rows.map((r) => [r.label, !!r.heading, !!r.check]),
                    [["YouTube Music", true, false], ["Yoru ni Kakeru", false, false], ["Deezer", true, false], ["夜に駆ける", false, false],
                     ["Automatic  ·  YouTube Music", false, true]])
            compare(SE.menuRows(facts, {}, "album").map((r) => [r.label, !!r.check]), [["Deezer", false], ["Single", false], ["Automatic  ·  Deezer", false]])
            compare(SE.menuRows(facts, SE.picked({}, "title", 2), "title").map((r) => !!r.check), [false, false, false, true, false])
            compare(SE.menuRows(facts, {}, "year"), [])
            const latin = { fields: [{ field: "title", shown: { value: "Yoru ni Kakeru", origin: "ytmusic" }, chosen: null, custom: null,
                                       auto: { value: "Yoru ni Kakeru", origin: "ytmusic", kind: "latin" },
                                       sources: [{ origin: "ytmusic", values: [{ id: 1, value: "Yoru ni Kakeru" }] }] }] }
            const rows2 = SE.menuRows(latin, {}, "title")
            compare(rows2[rows2.length - 1].label, "Automatic  ·  YouTube Music  ·  Latin")
            const cover = { fields: [{ field: "art", shown: { value: "https://caa/x.jpg", origin: "musicbrainz" }, chosen: null, custom: null,
                                       auto: { value: "https://caa/x.jpg", origin: "musicbrainz" },
                                       sources: [{ origin: "musicbrainz", values: [{ id: 7, value: "https://caa/x.jpg" }] },
                                                 { origin: "youtube", values: [{ id: 8, value: "https://i.ytimg.com/vi/x/hq.jpg" }] }] }] }
            const rows3 = SE.menuRows(cover, {}, "art")
            compare(rows3[rows3.length - 1].label, "Automatic  ·  MusicBrainz")
            compare(SE.fromLabel(cover, {}, "art"), "MusicBrainz")
            compare(SE.fromLabel(cover, SE.picked({}, "art", 8), "art"), "YouTube")
            const video = JSON.parse(JSON.stringify(cover))
            video.fields[0].auto = { value: "https://i.ytimg.com/vi/x/hq.jpg", origin: "youtube" }
            const rows4 = SE.menuRows(video, {}, "art")
            compare(rows4[rows4.length - 1].label, "Automatic  ·  YouTube")
        }

        function test_automatic_shows_what_the_sources_give() {
            editor.pick("album", { pick: null })
            compare(find(editor.contentItem, "box_album").text, "Single")
            compare(find(editor.contentItem, "from_album").label, "Deezer")
            editor.reset()
            compare(find(editor.contentItem, "box_album").text, "Single")
            editor.ok()
            compare(sidecar.writes(), [["song/unclaim", { trackId: "a", field: "album" }]])
        }

        function test_reset_takes_the_custom_values_away() {
            editor.reset()
            editor.ok()
            compare(sidecar.writes(), [["song/unclaim", { trackId: "a", field: "album" }]])
        }

        function test_lookup_asks_now_and_lists_what_it_finds() {
            editor.lookup()
            compare(sidecar.calls.filter((c) => c[0] === "song/lookup"), [["song/lookup", { trackId: "a" }]])
            compare(sidecar.calls.filter((c) => c[0] === "song/facts").length, 2)
            compare(editor.lookupError, "")
            verify(!editor.lookupBusy)
        }

        function test_lookup_with_no_match_reads_the_facts_again() {
            sidecar.lookupAnswer = { ok: true, found: false }
            editor.lookup()
            compare(sidecar.calls.filter((c) => c[0] === "song/facts").length, 2)
            compare(editor.lookupError, "No results found")
        }

        function test_lookup_says_acoustid_is_not_answering_beside_what_it_found() {
            sidecar.lookupAnswer = { ok: true, found: true, error: "acoustid: no answer" }
            editor.lookup()
            compare(sidecar.calls.filter((c) => c[0] === "song/facts").length, 2)
            compare(editor.lookupError, "acoustid: no answer")
            compare(ErrorText.lookup(editor.lookupError), "AcoustID isn't answering. Try again later.")
        }

        function test_lookup_with_no_answer_and_acoustid_down_never_says_no_match() {
            sidecar.lookupAnswer = { ok: true, found: false, error: "acoustid: no answer" }
            editor.lookup()
            compare(ErrorText.lookup(editor.lookupError), "AcoustID isn't answering. Try again later.")
            sidecar.lookupAnswer = { ok: true, found: false }
            editor.lookup()
            compare(ErrorText.lookup(editor.lookupError), "No match found.")
        }

        function test_names_sit_side_by_side_with_their_kind_and_source() {
            const rows = SE.nameRows(facts, "title", (l) => l === "en" ? "English" : l)
            compare(rows.map((r) => [r.label, r.names.map((n) => n.value)]),
                    [["Original", ["夜に駆ける"]], ["Latin", ["Yoru ni Kakeru"]], ["English", ["Racing into the Night"]]])
            compare(SE.originName("mb"), "MusicBrainz")
            editor.tab = "names"
            verify(find(editor.contentItem, "name_title_original") !== null)
        }

        function test_identifiers_link_each_source_page() {
            const mbid = "37fb25ca-1b27-4e5c-9b8a-2a8f3c6b9d01"
            const mbPage = "https://musicbrainz.org/recording/" + mbid
            const f = Object.assign({}, facts, {
                keys: facts.keys.concat([{ kind: "mbid", value: mbid, how: "inferred", copy: "youtube:a", source: "musicbrainz" }]),
                pages: [{ origin: "vocadb", url: "https://vocadb.net/S/812345" }, { origin: "musicbrainz", url: mbPage }] })
            const opened = []
            const open = editor.openUrl
            editor.openUrl = (u) => opened.push(u)
            editor.facts = f
            editor.tab = "identifiers"
            const page = find(editor.contentItem, "songPage_identifiers")
            compare(SE.pageRows(f, {}, null), [{ label: "VocaDB", url: "https://vocadb.net/S/812345" }])
            const voca = find(page, "pageRow_VocaDB"), mb = find(page, "keyPage_mbid")
            verify(voca !== null && voca.visible)
            verify(mb !== null && mb.visible)
            compare(voca.url, "https://vocadb.net/S/812345")
            compare(mb.url, mbPage)
            const link = voca.children.filter((c) => c.text === voca.url)[0]
            verify(link !== undefined)
            tryVerify(() => voca.mapToItem(null, 0, 0).y > mb.mapToItem(null, 0, 0).y)
            mouseClick(link)
            compare(opened, ["https://vocadb.net/S/812345"])
            compare(SE.pageRows(f, SE.dropKey({}, "mbid", mbid), null).map((r) => r.label), ["VocaDB", "MusicBrainz"])
            compare(SE.pageRows({ keys: [], pages: [{ origin: "x", url: "javascript:alert(1)" }] }, {}, null), [])
            editor.openUrl = open
        }

        function test_copies_are_named_as_versions_names_them() {
            editor.tab = "copies"
            const page = find(editor.contentItem, "songPage_copies")
            const texts = []
            const walk = (o) => { if (o.text !== undefined && typeof o.text === "string" && o.visible) texts.push(o.text); for (const c of o.children) walk(c) }
            walk(page)
            verify(texts.indexOf("Racing into the Night") >= 0, texts)
            verify(texts.indexOf("nb:1") < 0, texts)
        }

        readonly property var fanVideo: ({ key: "link:youtube:fan1", kind: "link", source: "youtube", name: "Yoru ni Kakeru (fan video)", recording: "other", kept: false, map: [] })
        function callsOf(method) { return sidecar.calls.filter((c) => c[0] === method) }
        function shown(name) { const o = find(editor.contentItem, name); return o !== null && o.visible }

        function test_add_audio_links_the_pasted_copy_and_lists_it_again() {
            editor.tab = "copies"
            const box = find(editor.contentItem, "addAudioBox")
            box.forceActiveFocus()
            keyClick(Qt.Key_A)
            editor.audioLink = "https://soundcloud.com/yoasobi/yoru"
            sidecar.answers = { "song/addCopy": { ok: true, result: { ok: true, key: "soundcloud:1" } } }
            keyClick(Qt.Key_Return)
            compare(callsOf("song/addCopy").map((c) => c[1].url), ["https://soundcloud.com/yoasobi/yoru"])
            compare(callsOf("song/facts").length, 2)
            compare(editor.audioLink, "")
            verify(player.calls.some((c) => c[0] === "dropPrefetch"))
        }

        function test_a_link_melo_cannot_play_says_so() {
            editor.tab = "copies"
            editor.audioLink = "https://example.com/x"
            sidecar.answers = { "song/addCopy": { ok: true, result: { ok: false, error: "notALink" } } }
            editor.addAudio()
            compare(find(editor.contentItem, "audioError").message, "Not a link melo can play.")
            compare(editor.audioLink, "https://example.com/x")
        }

        function test_remove_separates_a_joined_copy_and_the_own_copy_has_none() {
            editor.tab = "copies"
            const own = find(editor.contentItem, "copy_youtube:a"), joined = find(editor.contentItem, "copy_nullbeat:nb:1")
            compare(own.action, "")
            compare(joined.action, "Remove")
            joined.act()
            compare(callsOf("song/separate").map((c) => c[1].copy), ["nullbeat:nb:1"])
        }

        function menuOf() {
            for (const o of editor.data) if (o && o.openAt !== undefined && o.actions !== undefined) return o
            return null
        }
        function test_copy_and_video_rows_offer_copy_link_where_they_have_an_address() {
            const file = { key: "file:/v/one.mkv", kind: "file", source: "file", name: "one.mkv", recording: "other", kept: false, map: [],
                           url: "/v/one.mkv" }
            sidecar.answers = { "song/pictures": { ok: true, result: { pictures: [
                Object.assign({}, fanVideo, { url: "https://www.youtube.com/watch?v=fan1fan1fan" }), file,
                { key: "link:vimeo:v9", kind: "link", source: "vimeo", name: "No page", recording: "other", kept: false, map: [] }] } } }
            const copied = []
            const copy = editor.copyText
            editor.copyText = (t) => copied.push(t)
            editor.tab = "copies"
            waitForRendering(editor.contentItem)
            const menu = menuOf()
            verify(menu !== null)
            try {
                const rowsWith = (name) => {
                    const row = find(editor.contentItem, name)
                    verify(row !== null, name)
                    const area = find(row, "linkMenuArea")
                    if (!area.enabled) return []
                    mouseClick(row, row.width / 2, row.height / 2, Qt.RightButton)
                    tryVerify(() => menu.visible)
                    const labels = menu.actions.map((a) => a.label)
                    menu.actions[0].act()
                    menu.close()
                    return labels
                }
                compare(rowsWith("copy_nullbeat:nb:1"), ["Copy link"])
                compare(rowsWith("video_link:youtube:fan1"), ["Copy link"])
                compare(rowsWith("video_file:/v/one.mkv"), ["Copy link"])
                compare(rowsWith("copy_youtube:a"), [])
                compare(rowsWith("video_link:vimeo:v9"), [])
                compare(copied, ["https://nullbeat.example/track/1", "https://www.youtube.com/watch?v=fan1fan1fan", "/v/one.mkv"])
            } finally { editor.copyText = copy; menu.close() }
        }

        function test_add_video_links_it_checks_its_sync_and_lists_the_answer() {
            sidecar.answers = { "song/addVideo": { ok: true, result: { ok: true, key: "link:youtube:fan1" } },
                                "song/pictures": { ok: true, result: { pictures: [fanVideo] } } }
            editor.tab = "copies"
            editor.videoLink = "https://youtu.be/fan1fan1fan"
            editor.addVideo()
            compare(player.calls.filter((c) => c[0] === "checkVideo"), [["checkVideo", "a", "link:youtube:fan1"]])
            compare(find(editor.contentItem, "video_link:youtube:fan1").detail, "Checking…")
            sidecar.answers = { "song/pictures": { ok: true, result: { pictures: [Object.assign({}, fanVideo, { map: [{ from: 0, to: 200, videoAt: 3 }] })] } } }
            player.videoChecked("a", "link:youtube:fan1", "linked", "")
            compare(find(editor.contentItem, "video_link:youtube:fan1").detail, "In sync")
            compare(find(editor.contentItem, "videoCheckError").message, "")
        }

        function test_a_video_that_fails_its_check_says_why_and_is_not_offered() {
            sidecar.answers = { "song/pictures": { ok: true, result: { pictures: [
                { key: "youtube:a", kind: "copy", source: "youtube", name: "a", recording: "same", kept: false },
                Object.assign({}, fanVideo, { state: "unmatched" })] } } }
            editor.tab = "copies"
            editor.check("link:youtube:fan1")
            player.videoChecked("a", "link:youtube:fan1", "unmatched", "no match")
            compare(find(editor.contentItem, "video_link:youtube:fan1").detail, "No match")
            compare(find(editor.contentItem, "videoCheckError").message, "The video doesn't match this song.")
            compare(editor.videoOptions.map((o) => o.key), ["", "youtube:a"])
        }

        function test_a_linked_copy_reads_as_its_sound_says_once_it_is_heard() {
            const linked = { key: "soundcloud:9", source: "soundcloud", title: "Racing into the Night (upload)", link: "user", why: [] }
            sidecar.copiesNow = facts.copies.concat([linked])
            editor.reload()
            editor.tab = "copies"
            compare(find(editor.contentItem, "copy_soundcloud:9").detail, "Linked")
            sidecar.copiesNow = facts.copies.concat([Object.assign({}, linked, { link: "user", sound: "different" })])
            sidecar.notified("song/copiesChanged", { songId: "song:a" })
            compare(find(editor.contentItem, "copy_soundcloud:9").detail, "Linked  ·  Different sound")
            compare(find(editor.contentItem, "copy_soundcloud:9").action, "Remove")
            sidecar.copiesNow = facts.copies.concat([Object.assign({}, linked, { link: "exact" })])
            sidecar.notified("song/copiesChanged", { songId: "song:a" })
            compare(find(editor.contentItem, "copy_soundcloud:9").detail, "Exact")
            compare(find(editor.contentItem, "copy_soundcloud:9").action, "Remove")
            const reads = callsOf("song/facts").length
            sidecar.notified("song/copiesChanged", { songId: "song:b" })
            compare(callsOf("song/facts").length, reads)
        }

        function test_two_video_files_are_each_added_checked_and_offered() {
            const file = (path, name, map) => ({ key: "file:" + path, kind: "file", source: "file", name: name, recording: "other", kept: false, map: map })
            editor.tab = "copies"
            sidecar.answers = { "song/addVideoFile": { ok: true, result: { ok: true, key: "file:/v/one.mkv" } } }
            editor.addVideoFile("/v/one.mkv")
            sidecar.answers = { "song/addVideoFile": { ok: true, result: { ok: true, key: "file:/v/two.mp4" } },
                                "song/pictures": { ok: true, result: { pictures: [file("/v/one.mkv", "one.mkv", [{ from: 0, to: 200, videoAt: 1 }]),
                                                                                  file("/v/two.mp4", "two.mp4", [{ from: 0, to: 200, videoAt: 2 }])] } } }
            editor.addVideoFile("/v/two.mp4")
            compare(callsOf("song/addVideoFile").map((c) => c[1].path), ["/v/one.mkv", "/v/two.mp4"])
            compare(player.calls.filter((c) => c[0] === "checkVideo"), [["checkVideo", "a", "file:/v/one.mkv"], ["checkVideo", "a", "file:/v/two.mp4"]])
            player.videoChecked("a", "file:/v/one.mkv", "linked", "")
            player.videoChecked("a", "file:/v/two.mp4", "linked", "")
            compare(find(editor.contentItem, "video_file:/v/one.mkv").label, "File")
            compare(find(editor.contentItem, "video_file:/v/two.mp4").detail, "In sync")
            compare(editor.videoOptions.map((o) => o.label), ["Auto", "one.mkv", "two.mp4"])
            editor.pickVideo("file:/v/two.mp4")
            compare(player.calls.filter((c) => c[0] === "pictureFrom"), [["pictureFrom", "a", "file:/v/two.mp4", true]])
            sidecar.answers = { "song/addVideoFile": { ok: true, result: { ok: false, error: "already" } } }
            editor.addVideoFile("/v/one.mkv")
            compare(find(editor.contentItem, "videoError").message, "This song has that video.")
        }

        function test_several_videos_list_and_play_video_from_picks_one() {
            const second = Object.assign({}, fanVideo, { key: "link:youtube:fan2", name: "Yoru ni Kakeru (live)", map: [{ from: 0, to: 200, videoAt: 1 }] })
            sidecar.answers = { "song/pictures": { ok: true, result: { pictures: [Object.assign({}, fanVideo, { map: [{ from: 0, to: 200, videoAt: 3 }] }), second] } } }
            editor.tab = "copies"
            verify(shown("video_link:youtube:fan1"))
            verify(shown("video_link:youtube:fan2"))
            verify(shown("playVideoFrom"))
            compare(editor.videoOptions.map((o) => o.label), ["Auto", "Yoru ni Kakeru (fan video)", "Yoru ni Kakeru (live)"])
            editor.pickVideo("link:youtube:fan2")
            compare(player.calls.filter((c) => c[0] === "pictureFrom"), [["pictureFrom", "a", "link:youtube:fan2", true]])
            compare(find(editor.contentItem, "videoFrom").label, "Yoru ni Kakeru (live)")
            find(editor.contentItem, "video_link:youtube:fan1").act()
            compare(callsOf("song/videoUnlink").map((c) => c[1].key), ["link:youtube:fan1"])
        }

        function test_file_names_tags_the_file_with_the_original_or_shown_names() {
            let fileNames = undefined
            const got = () => ({ ok: true, result: Object.assign({ id: "a", title: "Song", source: "youtube", downloaded: true, fileName: "a.opus" },
                                                                 fileNames ? { fileNames: fileNames } : {}) })
            sidecar.answers = { "metadata/get": got() }
            editor.openFor("a")
            editor.tab = "sound"
            const head = find(editor.contentItem, "fileNames")
            verify(find(editor.contentItem, "fileNamesRow").visible)
            compare(head.label, "Original")
            fileNames = { title: "Retry Now" }
            sidecar.answers = { "metadata/get": got() }
            editor.tagFile("shown")
            compare(sidecar.calls.filter((c) => c[0] === "library/retagFiles").map((c) => [c[1].mode, c[1].ids]), [["shown", ["a"]]])
            compare(head.label, "Shown")
            fileNames = undefined
            sidecar.answers = { "metadata/get": got() }
            editor.tagFile("original")
            compare(head.label, "Original")
            sidecar.answers = { "metadata/get": { ok: true, result: { id: "a", title: "Song", source: "youtube" } } }
            editor.openFor("a")
            verify(!find(editor.contentItem, "fileNamesRow").visible)
        }
    }
}

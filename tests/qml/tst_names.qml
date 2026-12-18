// ctest: file reads
import QtQuick
import QtTest
import "../../src/qml/components/names.js" as Names
import "../../src/qml/components/skeletonmodel.js" as SkeletonModel
import "../../src/qml/components/discography.js" as Disco
import "../../src/qml/components/creatorpage.js" as CreatorPage

TestCase {
    name: "Names"

    ListModel { id: rowsModel }

    readonly property var row: ({ id: "v1", title: "Histrionic", channel: "Kikuo", album: "Kikuo Miku 6",
                                  shownTitle: "舞台性ナニカ", shownArtist: "きくお", shownAlbum: "きくおミク6" })

    function test_shown_names_win() {
        compare(Names.title(row), "舞台性ナニカ")
        compare(Names.artist(row), "きくお")
        compare(Names.album(row), "きくおミク6")
    }

    function test_no_shown_name_falls_back() {
        const t = { title: "Lemon", channel: "Kenshi Yonezu", album: "STRAY SHEEP", shownTitle: "", shownArtist: "" }
        compare(Names.title(t), "Lemon")
        compare(Names.artist(t), "Kenshi Yonezu")
        compare(Names.album(t), "STRAY SHEEP")
        compare(Names.title({}), "")
        compare(Names.artist({}), "")
        compare(Names.album({}), "")
        compare(Names.title(null), "")
        compare(Names.album({ album: { title: "Bootleg" } }), "")
    }

    function test_fold_matches_the_sidecars_table() {
        const r = new XMLHttpRequest()
        r.open("GET", Qt.resolvedUrl("../../sidecar/test-fixtures/names/fold.json"), false)
        r.send()
        verify(r.responseText.length > 0, "fold.json unread: the runner needs QML_XHR_ALLOW_FILE_READ=1")
        const rows = JSON.parse(r.responseText)
        verify(rows.length > 30)
        for (const [text, want] of rows) compare(Names.fold(text), want, text)
    }

    function test_fold_matches_width_and_kana() {
        compare(Names.fold("ＬＥＭＯＮ"), Names.fold("lemon"))
        compare(Names.fold("Beyoncé"), "beyonce")
        compare(Names.fold("ウッセェワ"), Names.fold("うっせぇわ"))
        compare(Names.fold("ﾌﾟﾚｲﾘｽﾄ"), Names.fold("プレイリスト"))
        compare(Names.fold("が"), "が")
        compare(Names.fold("가"), "가")
        compare(Names.fold("ラーメン"), "らーめん")
        compare(Names.fold("  Lemon  -  Live!! "), "lemon live")
        compare(Names.fold("Røyksopp"), "royksopp")
        compare(Names.fold("Straße"), "strasse")
        compare(Names.fold("Don’t Stop"), "don't stop")
        compare(Names.fold("#1 Fan"), "#1 fan")
        compare(Names.fold("A ' # B"), "a b")
        compare(Names.fold("「群青」"), "群青")
    }

    function test_the_players_track_keeps_its_own_names() {
        const t = Names.playerTrack(row)
        compare(t.title, "Histrionic")
        compare(t.channel, "Kikuo")
        compare(t.shownTitle, "舞台性ナニカ")
        compare(t.shownArtist, "きくお")
        compare(t.id, "v1")
        compare(t.album, "Kikuo Miku 6")
        compare(Names.title(t), "舞台性ナニカ")
        const plain = { id: "v2", title: "Lemon", channel: "Kenshi Yonezu" }
        compare(Names.playerTrack(plain).title, "Lemon")
        compare(Names.playerTrack(plain).channel, "Kenshi Yonezu")
        compare(Names.playerTrack(null), null)
    }

    function test_a_lookup_takes_the_original_names() {
        compare(Names.lookup(Names.playerTrack(row)), { artist: "Kikuo", title: "Histrionic" })
        compare(Names.lookup({ title: "Lemon" }), { artist: "", title: "Lemon" })
        compare(Names.lookup(null), { artist: "", title: "" })
    }

    function test_a_list_row_carries_its_shown_names_to_the_player() {
        compare(SkeletonModel.blank().shownTitle, "")
        const r = SkeletonModel.toRow({ id: "v1", title: "Histrionic", channel: "Kikuo", album: "Kikuo Miku 6",
                                        shownTitle: "舞台性ナニカ", shownArtist: "きくお", shownAlbum: "きくおミク6" })
        compare(Names.title(r), "舞台性ナニカ")
        compare(r.title, "Histrionic")
        compare(SkeletonModel.albumPart(r), " · きくおミク6")
        const t = SkeletonModel.tileTrack(r)
        compare(t.title, "Histrionic")
        compare(Names.playerTrack(t).title, "Histrionic")
        compare(Names.playerTrack(t).shownTitle, "舞台性ナニカ")
        compare(Names.playerTrack(t).shownArtist, "きくお")
        verify(SkeletonModel.tileTrack(SkeletonModel.toRow({ id: "v2", title: "Lemon" })).shownTitle === undefined)
    }

    function test_a_channel_pages_rows_show_the_shown_names() {
        const yt = { id: "v1", title: "Histrionic", channel: "Kikuo", album: "Kikuo Miku 6",
                     shownTitle: "舞台性ナニカ", shownArtist: "きくお" }
        compare(Disco.blank().shownTitle, "")
        const v = Disco.itemRow({ type: "track", track: yt })
        compare(Names.title(v), "舞台性ナニカ")
        const tr = Disco.trackRows("k", [yt])[0]
        compare(Names.title(tr), "舞台性ナニカ")
        compare(Names.artist(tr), "きくお")
        const t = Disco.trackOf(tr)
        compare(t.title, "Histrionic")
        compare(Names.playerTrack(t).title, "Histrionic")
        compare(Names.playerTrack(t).shownTitle, "舞台性ナニカ")
        const it = CreatorPage.itemOf({ type: "track", track: yt }, "Kikuo")
        compare(it.title, "舞台性ナニカ")
        compare(it.byline, "きくお")
        compare(it.track.title, "Histrionic")
        compare(Names.playerTrack(it.track).channel, "Kikuo")
        compare(Names.playerTrack(it.track).shownArtist, "きくお")
        compare(CreatorPage.tracksOf([it])[0].title, "Histrionic")
        compare(CreatorPage.tracksOf([it])[0].shownTitle, "舞台性ナニカ")
    }

    function test_a_shown_update_lands_once() {
        rowsModel.clear()
        for (const id of ["v1", "v2", "v1"])
            rowsModel.append(SkeletonModel.toRow({ id: id, title: "T " + id, channel: "C" }))
        Names.showIn(rowsModel, [{ id: "v1", shownTitle: "Gunjou", shownArtist: "YOASOBI" }], "vid")
        compare(rowsModel.get(0).shownTitle, "Gunjou")
        compare(rowsModel.get(2).shownArtist, "YOASOBI")
        compare(rowsModel.get(1).shownTitle, "")
        compare(rowsModel.get(0).title, "T v1")
        compare(rowsModel.get(0).channel, "C")
        compare(rowsModel.get(2).vid, "v1", "no row moved")
        Names.showIn(rowsModel, [{ id: "v1", shownTitle: "Later", shownArtist: "X" }, { id: "v2", shownTitle: "E", shownArtist: "F" }], "vid")
        compare(rowsModel.get(0).shownTitle, "Gunjou")
        compare(rowsModel.get(2).shownTitle, "Gunjou")
        compare(rowsModel.get(1).shownTitle, "E")
        rowsModel.append(SkeletonModel.blank())
        Names.showIn(rowsModel, [], "vid")
        Names.showIn(rowsModel, [{ id: "v9", shownTitle: "N", shownArtist: "" }], "vid")
        compare(rowsModel.get(3).shownTitle, "")
    }

    function test_a_pressed_row_takes_its_change_at_release() {
        const reg = Names.shownPresses()
        const applied = []
        const apply = (now) => applied.push(now.map((c) => c.shownTitle).join("+"))
        Names.rowPress(reg, "v1", true, apply)
        Names.takeShown(reg, [{ id: "v1", shownTitle: "Gunjou", shownArtist: "A" }, { id: "v2", shownTitle: "E", shownArtist: "B" }], apply)
        compare(applied, ["E"])
        Names.takeShown(reg, [{ id: "v1", shownTitle: "Z", shownArtist: "A" }, null], apply)
        Names.rowPress(reg, "v1", false, apply)
        compare(applied, ["E", "Gunjou"], "the first change waits for the release")
        Names.rowPress(reg, "v9", false, apply)
        Names.rowPress(reg, "", true, apply)
        Names.takeShown(reg, undefined, apply)
        compare(applied, ["E", "Gunjou"])
    }

    function test_items_take_their_changes_once() {
        const items = [{ kind: "song", videoId: "v1", title: "群青", channel: "YOASOBI - トピック" }, { kind: "album", browseId: "b1", title: "A" },
                       { kind: "song", videoId: "v2", title: "Lemon", channel: "米津玄師", shownTitle: "Shown already" }]
        const places = Names.showInItems(items, [{ id: "v1", shownTitle: "Gunjou", shownArtist: "YOASOBI" },
                                                 { id: "v2", shownTitle: "X", shownArtist: "Y" }], "videoId")
        compare(places.length, 1)
        compare(places[0].at, 0)
        compare(places[0].was.title, "群青")
        verify(items[0] !== places[0].was, "a new item where it stood")
        compare(items[0].title, "群青")
        compare(Names.title(items[0]), "Gunjou")
        compare(Names.artist(items[0]), "YOASOBI")
        compare(items[1].shownTitle, undefined)
        compare(items[2].shownTitle, "Shown already", "a row with shown names already is left alone")
        compare(Names.showInItems(items, [{ id: "v1", shownTitle: "Again", shownArtist: "" }], "videoId").length, 0)
        compare(Names.title(items[0]), "Gunjou")
    }

    function test_a_change_again_takes_every_row() {
        rowsModel.clear()
        for (const id of ["v1", "v2"])
            rowsModel.append(SkeletonModel.toRow({ id: id, title: "T " + id, channel: "C" }))
        Names.showIn(rowsModel, [{ id: "v1", shownTitle: "Gunjou", shownArtist: "YOASOBI" }], "vid")
        Names.showIn(rowsModel, [{ id: "v1", shownTitle: "", shownArtist: "", again: true },
                                 { id: "v2", shownTitle: "E", shownArtist: "F", again: true }], "vid")
        compare(rowsModel.get(0).shownTitle, "")
        compare(rowsModel.get(1).shownTitle, "E")
        const items = [{ kind: "song", videoId: "v1", title: "群青", channel: "A", shownTitle: "Gunjou" }]
        compare(Names.showInItems(items, [{ id: "v1", shownTitle: "Mine", shownArtist: "", again: true }], "videoId").length, 1)
        compare(Names.title(items[0]), "Mine")
        const reg = Names.shownPresses(), applied = []
        const apply = (now) => applied.push(now.map((c) => c.shownTitle).join("+"))
        Names.rowPress(reg, "v1", true, apply)
        Names.takeShown(reg, [{ id: "v1", shownTitle: "Old", shownArtist: "" }], apply)
        Names.takeShown(reg, [{ id: "v1", shownTitle: "New", shownArtist: "", again: true }], apply)
        Names.rowPress(reg, "v1", false, apply)
        compare(applied, ["New"], "the change again replaces the one waiting")
    }
}

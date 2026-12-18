import QtQuick
import QtTest
import "../../src/qml/components/likes.js" as L

TestCase {
    name: "Likes"

    function test_a_tracks_video() {
        compare(L.videoIdOf({ id: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12", youtubeId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12" }), "")
        compare(L.videoIdOf({ id: "sc:12345", source: "soundcloud" }), "")
        compare(L.videoIdOf({ id: "dQw4w9WgXcQ", source: "youtube" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf(null), "")
    }

    function test_a_soundcloud_copy_is_liked_as_its_video() {
        compare(L.videoIdOf({ id: "sc:12345", source: "soundcloud", songVideoId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12", songVideoId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12", youtubeId: "aaaaaaaaaaa", songVideoId: "dQw4w9WgXcQ" }), "aaaaaaaaaaa")
        compare(L.videoIdOf({ id: "bbbbbbbbbbb", songVideoId: "dQw4w9WgXcQ" }), "bbbbbbbbbbb")
        compare(L.ownVideoIdOf({ id: "sc:12345", source: "soundcloud", songVideoId: "dQw4w9WgXcQ" }), "")
    }

    function test_unknown_is_neither() {
        compare(L.ratingOf({}, "a", "", null), "INDIFFERENT")
        compare(L.ratingOf({}, "a", "a", {}), "INDIFFERENT")
        compare(L.ratingOf({}, "a", "a", { likeStatus: "INDIFFERENT" }), "INDIFFERENT")
        compare(L.ratingOf({}, "", "", { likeStatus: "LIKE" }), "INDIFFERENT")
    }

    function test_the_playing_video_reads_next() {
        compare(L.ratingOf({}, "a", "a", { likeStatus: "LIKE" }), "LIKE")
        compare(L.ratingOf({}, "a", "a", { likeStatus: "DISLIKE" }), "DISLIKE")
        compare(L.ratingOf({}, "b", "a", { likeStatus: "LIKE" }), "INDIFFERENT")
    }

    function test_this_sessions_change_wins() {
        compare(L.ratingOf({ a: "INDIFFERENT" }, "a", "a", { likeStatus: "LIKE" }), "INDIFFERENT")
        compare(L.ratingOf({ a: "DISLIKE" }, "a", "a", { likeStatus: "LIKE" }), "DISLIKE")
        compare(L.ratingOf({ b: "LIKE" }, "b", "a", null), "LIKE")
    }

    function test_like_and_dislike_exclude_each_other() {
        compare(L.toggled("DISLIKE", "LIKE"), "LIKE")
        compare(L.toggled("LIKE", "LIKE"), "INDIFFERENT")
        compare(L.toggled("LIKE", "DISLIKE"), "DISLIKE")
        compare(L.toggled("INDIFFERENT", "DISLIKE"), "DISLIKE")
        const k = L.withRating(L.withRating({}, "a", "LIKE"), "a", "DISLIKE")
        compare(L.ratingOf(k, "a", "", null), "DISLIKE")
    }

    function test_a_refused_call_puts_back_what_was_there() {
        const before = { b: "LIKE" }
        const liked = L.withRating(before, "a", "LIKE")
        compare(L.ratingOf(liked, "a", "", null), "LIKE")
        compare(before.a, undefined)
        const back = L.reverted(liked, "a", "LIKE", undefined)
        verify(!("a" in back))
        compare(back.b, "LIKE")
        const disliked = L.withRating({ a: "LIKE" }, "a", "DISLIKE")
        compare(L.reverted(disliked, "a", "DISLIKE", "LIKE").a, "LIKE")
        const removed = L.withRating({}, "a", "INDIFFERENT")
        compare(L.ratingOf(L.reverted(removed, "a", "INDIFFERENT", undefined), "a", "a", { likeStatus: "LIKE" }), "LIKE")
        const moved = L.withRating(liked, "a", "DISLIKE")
        compare(L.reverted(moved, "a", "LIKE", undefined), moved)
    }

    function test_menu_entries() {
        const labels = (r) => L.entries(r).map((e) => e.label + ">" + e.rating)
        compare(labels("INDIFFERENT"), ["Like>LIKE", "Dislike>DISLIKE"])
        compare(labels("LIKE"), ["Remove like>INDIFFERENT", "Dislike>DISLIKE"])
        compare(labels("DISLIKE"), ["Like>LIKE", "Remove dislike>INDIFFERENT"])
    }

    function test_a_dislike_of_the_playing_video_skips_it() {
        verify(L.skips("DISLIKE", "abc", "abc", true))
        verify(L.skips("DISLIKE", "abc", "abc", undefined))
        verify(!L.skips("DISLIKE", "abc", "abc", false))
        verify(!L.skips("DISLIKE", "abc", "xyz", true))
        verify(!L.skips("LIKE", "abc", "abc", true))
        verify(!L.skips("INDIFFERENT", "abc", "abc", true))
    }

    function test_rate_sends_the_track() {
        const calls = []
        const t = { id: "sc:12345", source: "soundcloud", songVideoId: "dQw4w9WgXcQ" }
        L.send((m, p, cb) => calls.push({ m: m, p: p }), "dQw4w9WgXcQ", "LIKE", t, () => {})
        compare(calls.length, 1)
        compare(calls[0].m, "likes/rate")
        compare(calls[0].p.videoId, "dQw4w9WgXcQ")
        compare(calls[0].p.rating, "LIKE")
        compare(calls[0].p.track, t)
    }

    function test_rate_sends_the_rating_shown_before() {
        const calls = []
        L.send((m, p, cb) => calls.push(p), "dQw4w9WgXcQ", "INDIFFERENT", null, () => {}, null, "LIKE")
        compare(calls[0].was, "LIKE")
        L.send((m, p, cb) => calls.push(p), "dQw4w9WgXcQ", "LIKE", null, () => {})
        compare(calls[1].was, undefined)
    }

    function test_a_refusal_still_reverts() {
        let refused = null
        L.send((m, p, cb) => cb({ ok: false, error: "like 401" }), "a", "LIKE", null, (e) => refused = e)
        compare(refused, "like 401")
        refused = null
        L.send((m, p, cb) => cb({ ok: true, result: { ok: true } }), "a", "LIKE", null, (e) => refused = e)
        compare(refused, null)
        L.send((m, p, cb) => cb(null), "a", "LIKE", null, (e) => refused = e)
        compare(refused, "")
    }

    function test_a_song_with_no_video_is_rated_as_its_copy() {
        compare(L.keyOf({ id: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.keyOf({ id: "sc:12345", source: "soundcloud", songVideoId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.keyOf({ id: "sc:12345", source: "soundcloud" }), "soundcloud:sc:12345")
        compare(L.keyOf({ id: "local-12", youtubeId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.keyOf({ id: "local-12" }), "downloaded:local-12")
        compare(L.keyOf(null), "")
    }

    function test_melos_own_like_is_read() {
        compare(L.ratingOf({}, "a", "a", { likeStatus: "INDIFFERENT" }, { a: "LIKE" }), "LIKE")
        compare(L.ratingOf({}, "a", "a", { likeStatus: "LIKE" }, { a: "DISLIKE" }), "DISLIKE")
        compare(L.ratingOf({}, "a", "a", { likeStatus: "LIKE" }, { a: "" }), "LIKE")
        compare(L.ratingOf({ a: "INDIFFERENT" }, "a", "a", null, { a: "LIKE" }), "INDIFFERENT")
    }

    function test_toggle_falls_back_to_the_playing_track() {
        const playing = { id: "dQw4w9WgXcQ" }, other = { id: "bbbbbbbbbbb" }
        compare(L.trackFor(null, "dQw4w9WgXcQ", "dQw4w9WgXcQ", playing), playing)
        compare(L.trackFor(other, "bbbbbbbbbbb", "dQw4w9WgXcQ", playing), other)
        compare(L.trackFor(null, "bbbbbbbbbbb", "dQw4w9WgXcQ", playing), null)
    }

    function test_menu_entries_pass_the_track() {
        const t = { id: "sc:12345", source: "soundcloud" }
        const calls = []
        const es = L.menu(t, "INDIFFERENT", (id, rating, track) => calls.push([id, rating, track]), true)
        compare(es.map((e) => e.label), ["Like", "Dislike"])
        es[0].act()
        compare(calls.length, 1)
        compare(calls[0][0], "soundcloud:sc:12345")
        compare(calls[0][1], "LIKE")
        compare(calls[0][2], t)
        compare(L.menu({ id: "local-1" }, "INDIFFERENT", () => {}, true).length, 2)
        compare(L.menu(null, "INDIFFERENT", () => {}, true).length, 0)
    }

    function test_a_row_acts_on_what_it_shows() {
        const t = { id: "sc:12345", source: "soundcloud", songVideoId: "dQw4w9WgXcQ" }
        const stored = { "dQw4w9WgXcQ": "LIKE", "soundcloud:sc:12345": "LIKE" }
        const rating = L.ratingOf({}, L.keyOf(t), "", null, stored)
        compare(rating, "LIKE")
        const calls = []
        const es = L.menu(t, rating, (id, r) => calls.push(r), true)
        compare(es[0].label, "Remove like")
        es[0].act()
        compare(calls, ["INDIFFERENT"])
    }

    function test_no_like_row_before_the_first_map() {
        const t = { id: "sc:12345", source: "soundcloud" }
        compare(L.menu(t, "INDIFFERENT", () => {}, false).length, 0)
        compare(L.menu(t, "INDIFFERENT", () => {}, true).length, 2)
    }

    function test_the_map_takes_over_settled_ratings() {
        const known = { a: "LIKE", b: "LIKE", c: "INDIFFERENT", d: "INDIFFERENT", e: "LIKE" }
        const settled = { a: true, b: true, c: true, d: true }
        const p = L.pruned(known, settled, { a: "LIKE", d: "LIKE" })
        compare(Object.keys(p).sort(), ["c", "e"])
        compare(known.a, "LIKE")
    }
}

import QtQuick
import QtTest
import "../../src/qml/components/likes.js" as L

// How a video is rated: this session's change first, the playing video's
// /next answer next, neither otherwise. Like and dislike exclude each other,
// and a refused call puts back what was there.
TestCase {
    name: "Likes"

    function test_a_tracks_video() {
        compare(L.videoIdOf({ id: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12", youtubeId: "dQw4w9WgXcQ" }), "dQw4w9WgXcQ")
        compare(L.videoIdOf({ id: "local-12" }), "")
        compare(L.videoIdOf(null), "")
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
        // another video's answer is not this one's
        compare(L.ratingOf({}, "b", "a", { likeStatus: "LIKE" }), "INDIFFERENT")
    }

    function test_this_sessions_change_wins() {
        compare(L.ratingOf({ a: "INDIFFERENT" }, "a", "a", { likeStatus: "LIKE" }), "INDIFFERENT")
        compare(L.ratingOf({ a: "DISLIKE" }, "a", "a", { likeStatus: "LIKE" }), "DISLIKE")
        compare(L.ratingOf({ b: "LIKE" }, "b", "a", null), "LIKE")
    }

    function test_like_and_dislike_exclude_each_other() {
        // Like pressed while disliked: liked; pressed again: neither
        compare(L.toggled("DISLIKE", "LIKE"), "LIKE")
        compare(L.toggled("LIKE", "LIKE"), "INDIFFERENT")
        compare(L.toggled("LIKE", "DISLIKE"), "DISLIKE")
        compare(L.toggled("INDIFFERENT", "DISLIKE"), "DISLIKE")
        const k = L.withRating(L.withRating({}, "a", "LIKE"), "a", "DISLIKE")
        compare(L.ratingOf(k, "a", "", null), "DISLIKE")
        compare(L.method("LIKE"), "yt/like")
        compare(L.method("DISLIKE"), "yt/dislike")
        compare(L.method("INDIFFERENT"), "yt/removeLike")
    }

    function test_a_refused_call_puts_back_what_was_there() {
        const before = { b: "LIKE" }
        const liked = L.withRating(before, "a", "LIKE")
        compare(L.ratingOf(liked, "a", "", null), "LIKE")
        compare(before.a, undefined)           // not changed in place
        const back = L.reverted(liked, "a", "LIKE", undefined)
        verify(!("a" in back))
        compare(back.b, "LIKE")
        // a refused dislike of a liked video leaves it liked
        const disliked = L.withRating({ a: "LIKE" }, "a", "DISLIKE")
        compare(L.reverted(disliked, "a", "DISLIKE", "LIKE").a, "LIKE")
        // a refused removal falls back to what YouTube reported
        const removed = L.withRating({}, "a", "INDIFFERENT")
        compare(L.ratingOf(L.reverted(removed, "a", "INDIFFERENT", undefined), "a", "a", { likeStatus: "LIKE" }), "LIKE")
        // a later change is not undone by an earlier refusal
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
}

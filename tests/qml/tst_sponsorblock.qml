import QtQuick
import QtTest
import "../../src/qml/components/sponsorblock.js" as SB

// When SponsorBlock skips: running into a chosen range, never a scrub into one.
TestCase {
    name: "SponsorBlock"

    // merged ranges as PlaybackCoordinator publishes them
    function offtopic() { return [{ start: 0, end: 20, category: "music_offtopic" },
                                  { start: 200, end: 215, category: "music_offtopic" }] }

    function test_off_until_chosen_then_every_category_but_filler_skips() {
        compare(SB.DEFAULT_ON, false)
        const all = SB.CATEGORIES.map((c) => c.key)
        compare(all, ["music_offtopic", "sponsor", "selfpromo", "interaction", "intro",
                      "outro", "preview", "hook", "filler"])
        const defaults = all.filter((k) => k !== "filler")
        compare(SB.defaultSkip(), defaults)
        compare(SB.skipList(undefined), defaults)
        compare(SB.skipList([]), [])
        compare(SB.skipList("sponsor"), defaults)
        compare(SB.skipList(all), all)
    }

    function test_toggled_keeps_settings_order() {
        compare(SB.toggled(["music_offtopic"], "selfpromo", true), ["music_offtopic", "selfpromo"])
        compare(SB.toggled(["sponsor", "music_offtopic"], "music_offtopic", false), ["sponsor"])
    }

    function test_a_range_at_the_start_skips_on_the_first_tick() {
        compare(SB.skipTarget(offtopic(), 0.2, SB.START, 0.2, 240), 20)
    }

    function test_running_into_a_range_skips_to_its_end() {
        compare(SB.skipTarget(offtopic(), 200.1, 199.9, 0.25, 240), 215)
    }

    function test_a_scrub_into_a_range_plays_it() {
        // a jump from 50 s to 205 s in a quarter second is a scrub
        compare(SB.skipTarget(offtopic(), 205, 50, 0.25, 240), -1)
        // after the scrub, ticks inside the range never skip
        compare(SB.skipTarget(offtopic(), 205.25, 205, 0.25, 240), -1)
    }

    function test_a_late_tick_still_counts_as_running_in() {
        // ticks held through a window resize arrive several seconds apart
        compare(SB.skipTarget(offtopic(), 204, 198, 6, 240), 215)
    }

    function test_ranges_that_arrive_mid_play_skip_from_where_playback_is() {
        compare(SB.skipTarget(offtopic(), 5, SB.LATE, 0, 240), 20)
        compare(SB.skipTarget(offtopic(), 30, SB.LATE, 0, 240), -1)
    }

    function test_a_restart_skips_the_opening_range_again() {
        compare(SB.skipTarget(offtopic(), 0.25, 238, 0.25, 240), 20)
    }

    function test_nothing_to_skip_near_a_range_end() {
        compare(SB.skipTarget(offtopic(), 214.7, 214.4, 0.25, 240), -1)
    }

    function test_a_range_past_the_end_stops_at_the_duration() {
        const rs = [{ start: 230, end: 245, category: "music_offtopic" }]
        compare(SB.skipTarget(rs, 230.1, 229.9, 0.25, 240), 240)
    }

    function test_the_closed_list_reads_all_none_one_or_a_count() {
        compare(SB.summary(SB.defaultSkip()), "8 of 9")
        const all = SB.toggled(SB.defaultSkip(), "filler", true)
        compare(SB.summary(all), "All")
        compare(SB.summary([]), "None")
        compare(SB.summary(["sponsor"]), "Sponsor")
        compare(SB.summary(SB.toggled(all, "filler", false)), "8 of 9")
        compare(SB.summary(["sponsor", "unknown"]), "Sponsor")
    }
}

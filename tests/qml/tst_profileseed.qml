import QtQuick
import QtTest
import "../../src/qml/components/profileseed.js" as Seed
import "../../src/qml/components/accounts.js" as Accounts

// Create profile from playlist: the count while it is made, then what came of it.
TestCase {
    name: "ProfileSeed"

    function report(profile, done, total, state, failed) {
        return { profile: profile, done: done, total: total, state: state || "seeding", failed: failed || 0 }
    }

    function test_the_count_shows_while_making() {
        const m = Seed.merged({}, report("Jazz", 12, 40))
        compare(Seed.detail(m, "Jazz"), "12 of 40")
        const n = Seed.notices(m)
        compare(n.length, 1)
        compare(n[0].message, "“Jazz” 12 of 40")
        compare(n[0].sticky, true)
    }

    function test_a_later_report_replaces_the_count() {
        let m = Seed.merged({}, report("Jazz", 3, 40))
        m = Seed.merged(m, report("Jazz", 6, 40))
        compare(Seed.detail(m, "Jazz"), "6 of 40")
    }

    function test_done_offers_the_switch() {
        const n = Seed.notices(Seed.merged({}, report("Jazz", 40, 40, "done")))
        compare(n[0].message, "“Jazz” is ready")
        compare(n[0].actions.map((a) => a.id), ["switch"])
        compare(Seed.detail(Seed.merged({}, report("Jazz", 40, 40, "done")), "Jazz"), "")
    }

    function test_done_with_failures_says_how_many_went_in() {
        const n = Seed.notices(Seed.merged({}, report("Jazz", 40, 40, "done", 3)))
        compare(n[0].message, "“Jazz” is ready · 37 of 40 added")
    }

    function test_nothing_taken_is_an_error() {
        const n = Seed.notices(Seed.merged({}, report("Jazz", 5, 5, "done", 5)))
        compare(n[0].actions.length, 0)
        verify(n[0].message.indexOf("Check your connection") > 0)
    }

    function test_stopped_says_where() {
        compare(Seed.notices(Seed.merged({}, report("Jazz", 9, 40, "stopped")))[0].message, "“Jazz” stopped at 9 of 40")
    }

    function test_a_gone_profile_drops_out() {
        const m = Seed.merged(Seed.merged({}, report("Jazz", 1, 4)), report("Bop", 1, 4))
        compare(Object.keys(Seed.pruned(m, ["Bop", "Default"])), ["Bop"])
        compare(Object.keys(Seed.without(m, "Bop")), ["Jazz"])
    }

    function test_the_account_menu_shows_the_count_beside_the_profile() {
        const e = Accounts.entries({ profiles: ["Default", "Jazz"], browsers: [], cookieSource: "guest",
                                     cookieProfile: "Default", browser: "", status: {}, access: {},
                                     seeding: Seed.merged({}, report("Jazz", 12, 40)) })
        compare(e.map((x) => x.label), ["Default", "Jazz · 12 of 40", "No account"])
        compare(e.find((x) => x.id === "Jazz").name, "Jazz")
    }
}

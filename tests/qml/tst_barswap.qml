import QtQuick
import QtTest
import "../../src/qml/components/barswap.js" as Swap

TestCase {
    name: "BarSwap"

    function test_no_transition_lands_at_once() {
        compare(Swap.backingAction("none", false, false), "snap")
        compare(Swap.backingAction("none", false, true), "snap")
    }

    function test_a_bar_behind_the_flip_lands_at_once() {
        compare(Swap.backingAction("rise", true, false), "snap")
        compare(Swap.backingAction("rise", true, true), "snap")
    }

    function test_the_ground_waits_for_a_swap_that_is_waiting() {
        compare(Swap.backingAction("rise", false, true), "hold")
        compare(Swap.backingAction("blur", false, true), "hold")
        compare(Swap.backingAction("height", false, true), "hold")
    }

    function test_and_plays_at_once_when_nothing_is_waiting() {
        compare(Swap.backingAction("rise", false, false), "play")
        compare(Swap.backingAction("fade", false, false), "play")
    }

    function test_the_ground_does_not_move_while_the_swap_is_waiting() {
        compare(Swap.groundProgress(true, 0.0, 0.25), 0.0)
        compare(Swap.groundProgress(true, 0.0, 0.60), 0.0)
        compare(Swap.groundProgress(true, 0.0, 1.00), 0.0)
    }

    function test_and_then_arrives_exactly_with_them() {
        for (const t of [0.0, 0.25, 0.5, 0.75, 1.0])
            compare(Swap.groundProgress(true, t, 1.0), t)
    }

    function test_the_bar_keeps_its_height_while_the_swap_is_waiting() {
        compare(Swap.barHeight(true, 56, 0.0, 96), 56)
        compare(Swap.barHeight(true, 96, 0.0, 56), 96)
    }
    function test_and_then_eases_to_the_new_one() {
        compare(Swap.barHeight(true, 56, 0.01, 96), 96)
        compare(Swap.barHeight(true, 56, 1.0, 96), 96)
    }
    function test_no_swap_means_the_settled_height() {
        compare(Swap.barHeight(false, 56, 0.0, 77), 77)
        compare(Swap.barHeight(true, 0, 0.0, 77), 77)
    }

    function test_a_backing_changed_by_itself_runs_its_own_animation() {
        compare(Swap.groundProgress(false, 0.0, 0.35), 0.35)
        compare(Swap.groundProgress(false, 1.0, 0.60), 0.60)
    }
}

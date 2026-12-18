import QtQuick
import QtTest
import "../../src/qml/components"

Item {
    width: 600; height: 100
    SkeletonText { id: text; width: 400; loading: true; placeholderWidth: 300 }
    SkeletonValue { id: value; y: 40; width: 400; loading: true; placeholderWidth: 300 }

    TestCase {
        name: "SkeletonBar"
        when: windowShown
        function test_bar_follows_its_box() {
            tryCompare(text, "barWidth", 300)
            text.width = 120
            compare(text.barWidth, 120)
            text.width = 500
            compare(text.barWidth, 300)
            tryCompare(value, "barWidth", 300)
            value.width = 90
            compare(value.barWidth, 90)
        }
    }
}

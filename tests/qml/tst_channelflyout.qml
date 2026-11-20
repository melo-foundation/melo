import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The Go to channel panel of a track with several channels: a row a channel,
// the row opens it, its button subscribes that channel alone.
Item {
    id: root
    width: 400; height: 300
    readonly property string a: "UCaaaaaaaaaaaaaaaaaaaaaa"
    readonly property string b: "UCbbbbbbbbbbbbbbbbbbbbbb"
    readonly property string c: "UCcccccccccccccccccccccc"

    QtObject {
        id: store
        property var subscribed: ({})
        property var calls: []
        signal listChanged()
        function stateOf(id, other) { return { subscribed: !!subscribed[id] } }
        function subscribe(ch) { calls = calls.concat(["sub " + ch.id]); subscribed = Object.assign({}, subscribed, { [ch.id]: true }); listChanged() }
        function unsubscribe(ch) { calls = calls.concat(["unsub " + ch.id]); const s = Object.assign({}, subscribed); delete s[ch.id]; subscribed = s; listChanged() }
    }
    QtObject {
        id: nav
        property bool available: true
        property var opened: []
        function openCreator(ref) { opened = opened.concat([ref.id]) }
    }
    ChannelFlyout { id: fly; store: store; nav: nav }

    function find(it, name, out) {
        if (it.objectName === name) out.push(it)
        for (let i = 0; i < it.children.length; i++) find(it.children[i], name, out)
        return out
    }

    TestCase {
        name: "ChannelFlyout"
        when: windowShown
        function init() { store.subscribed = ({ [root.b]: true }); store.calls = []; nav.opened = [] }
        function cleanup() { fly.close() }
        function show() {
            fly.openAt(root.Window.window, 20, 20, [{ id: root.a, name: "Alpha" }, { id: root.b, name: "Beta" }, { id: root.c, name: "Gamma" }])
            tryCompare(fly, "visible", true)
            const rows = root.find(fly.contentItem, "channelRow", [])
            compare(rows.length, 3)
            tryVerify(() => rows[2].y > rows[1].y && rows[1].y > rows[0].y)
            return rows
        }
        function btn(row) { return root.find(row, "channelSubscribe", [])[0] }

        function test_lists_every_channel() {
            compare(show().map((r) => r.modelData.name), ["Alpha", "Beta", "Gamma"])
        }

        function test_a_row_opens_its_channel() {
            const rows = show()
            mouseClick(rows[2], 10, rows[2].height / 2)
            compare(nav.opened, [root.c])
            verify(!fly.visible)
        }

        function test_each_button_is_its_own_channels_state() {
            const rows = show()
            compare(rows.map((r) => btn(r).label), ["Subscribe", "Subscribed", "Subscribe"])
            mouseClick(btn(rows[0]))
            compare(store.calls, ["sub " + root.a])
            mouseClick(btn(rows[1]))
            compare(store.calls, ["sub " + root.a, "unsub " + root.b])
            compare(rows.map((r) => btn(r).label), ["Subscribed", "Subscribe", "Subscribe"])
            compare(nav.opened, [])
            verify(fly.visible)
        }

        function test_keyboard_opens_a_channel() {
            show()
            keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(nav.opened, [root.b])
        }
    }
}

import QtQuick

QtObject {
    id: fs
    property var store: null
    property var player: null
    property string failCause: ""
    property string failTrack: ""
    property string startedFor: ""
    property bool following: false
    readonly property bool busy: following && store !== null && (store.signinPending || store.signinFrom !== null)
    signal failed(var error)

    function start(prompt) {
        if (!store || following || store.signinPending) return
        startedFor = failTrack
        store.signIn(prompt)
        following = store.signinPending || store.signinFrom !== null
    }
    function check() {
        if (!following || store.signinPending || store.signinFrom !== null) return
        following = false
        Qt.callLater(fs.finish)
    }
    function finish() {
        if (store.signinError) { fs.failed(store.signinError); return }
        const same = fs.failCause !== "" && fs.startedFor !== "" && fs.failTrack === fs.startedFor
        fs.startedFor = ""
        if (store.signin.state === "done" && same && player) player.answerFailure("retry")
    }
    property Connections watch: Connections {
        target: fs.store
        function onSigninPendingChanged() { fs.check() }
        function onSigninFromChanged() { fs.check() }
    }
}

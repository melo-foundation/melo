pragma Singleton
import QtQuick

// The one request to open a creator: every "Go to channel" sends it, and the
// view that shows creators answers it. available is set by that view; until
// one exists, Go to channel is not offered.
QtObject {
    property bool available: false
    // ref: { id, name } — a UC… id, which creator/resolve turns into the creator
    signal creatorRequested(var ref)
    function openCreator(ref) { if (ref && ref.id) creatorRequested(ref) }
}

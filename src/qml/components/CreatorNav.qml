pragma Singleton
import QtQuick

// The one request to open a creator: every "Go to channel" sends it, and the
// window answers it, building the channel page if it is not built.
QtObject {
    // ref: { id, name } — a UC… id, which creator/resolve turns into the creator;
    // or { videoId, name }, the video's channel, found by the page that opens
    signal creatorRequested(var ref)
    function openCreator(ref) { if (ref && (ref.id || ref.videoId)) creatorRequested(ref) }
}

pragma Singleton
import QtQuick

QtObject {
    signal creatorRequested(var ref)
    function openCreator(ref) {
        if (ref && (ref.id || ref.videoId || (ref.artist === true && (ref.owner || ref.name)))) creatorRequested(ref)
    }
}

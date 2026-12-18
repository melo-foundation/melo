.pragma library

function wanted(view, miniPlayer, npVideo, miniVisWanted, miniQueueShown, popupVideo, expanding) {
    if ((!miniPlayer || expanding) && view === 5 && npVideo) return true
    if (miniPlayer && miniVisWanted && miniQueueShown && popupVideo) return true
    return false
}

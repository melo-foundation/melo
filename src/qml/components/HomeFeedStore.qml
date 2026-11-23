import QtQuick

// Home's feed kept outside the page, so a Home page built again (Low unloads hidden
// pages) shows the same feed, chips and place without fetching them again.
QtObject {
    // what HomeView.saveFeed() left: null when there is nothing to show again
    property var saved: null
}

import QtQuick
import ".."

// MeloUi.theme for plugin QML: the theme's flat values (a fill gives its base
// colour), handed to `feed` once per change.
QtObject {
    property var feed: null
    readonly property var values: ({
        window: Theme.window, page: Theme.page, chrome: Theme.chrome,
        button: Theme.button, buttonHover: Theme.buttonHover, buttonPress: Theme.buttonPress,
        border: Theme.border, borderStrong: Theme.borderStrong,
        text: Theme.text, textSoft: Theme.textSoft, textDim: Theme.textDim, textFaint: Theme.textFaint,
        accent: Theme.accent, onAccent: Theme.textOnAccent, accentHover: Theme.accentHover,
        field: Theme.input,   // the role melo's own text fields draw on
        radiusSm: Theme.radii.small, radiusMd: Theme.radii.medium, radiusLg: Theme.radii.large,
        fontFamily: Theme.fontFamily, fontScale: Theme.fontScale })
    function publish() { if (feed) feed.publish(values) }
    onValuesChanged: publish()
    onFeedChanged: publish()
}

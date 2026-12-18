import QtQuick

QtObject {
    id: entry

    signal resetAccent()
    onResetAccent: MeloUi.settings.set("accent", "green")

    readonly property color accentColor:
        MeloUi.settings.values.accent === "blue" ? "#4f9cff"
      : MeloUi.settings.values.accent === "red"  ? "#ff5f56"
                                                 : "#42d17a"
}

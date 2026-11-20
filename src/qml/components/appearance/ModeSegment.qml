import QtQuick

// Light · Dark · Auto. Reports a pick; the owner saves it and sets `value`.
SegmentPick {
    key: "mode"
    value: "auto"
    options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "auto", label: "Auto" }]
}

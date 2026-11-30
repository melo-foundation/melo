import QtQuick
import ".."
import "../.."

// The arranger's colour knobs for its pick: a stack's look, shape and text; a key's inks
Column {
    id: al
    property var arranger: null
    objectName: "arrangerLookRows"
    width: parent ? parent.width : 300
    readonly property var item: arranger ? arranger.pickedItem : null
    readonly property bool look: item !== null && !!arranger.pickedIsBox && arranger.pickedPath.length > 0
    readonly property string type: item && !arranger.pickedIsBox ? item.type || "spacer" : ""
    readonly property bool key: type === "prev" || type === "play" || type === "playdisc" || type === "next"
    readonly property string shape: look ? (item.shape || "rect") : ""
    function px(k, d) { return item && typeof item[k] === "number" ? Number(item[k]) : d }

    KnobLook { visible: al.look; arranger: al.arranger; label: "Look"; key: "look" }
    KnobChoice {
        visible: al.look; arranger: al.arranger; label: "Shape"; key: "shape"; current: al.shape
        options: [ { v: "rect", l: "Box" }, { v: "round", l: "Rounded" }, { v: "stadium", l: "Pill" }, { v: "circles", l: "Circles" } ]
        map: (v) => v === "rect" ? undefined : v
    }
    KnobNum { visible: al.shape === "round"; arranger: al.arranger; label: "Corners"; key: "corners"; lo: 0; hi: 24
              value: al.px("corners", Theme.radii.medium) }
    KnobNum { visible: al.look; arranger: al.arranger; label: "Inset"; key: "inset"; lo: -24; hi: 24; value: al.px("inset", 0)
              write: (k, v) => al.arranger.setKnobs({ inset: v === 0 ? undefined : v, insetTop: undefined, insetRight: undefined,
                                                      insetBottom: undefined, insetLeft: undefined }) }
    KnobLook { visible: al.look; arranger: al.arranger; label: "Text"; key: "text"; inks: true; none: "Theme" }
    KnobNum { visible: al.shape === "circles"; arranger: al.arranger; label: "Neck"; key: "neck"; lo: 0; hi: 240; value: al.px("neck", 0)
              write: (k, v) => al.arranger.setKnob(k, v === 0 ? undefined : v) }
    KnobNum { visible: al.shape === "circles"; arranger: al.arranger; label: "Drop"; key: "drop"; lo: -16; hi: 32; value: al.px("drop", 0)
              write: (k, v) => al.arranger.setKnob(k, v === 0 ? undefined : v) }
    KnobNum { visible: al.shape === "circles"; arranger: al.arranger; label: "Tail"; key: "tail"; lo: 0; hi: 96; value: al.px("tail", 0)
              write: (k, v) => al.arranger.setKnob(k, v === 0 ? undefined : v) }
    KnobLook { visible: al.key; arranger: al.arranger; label: "Face"; key: "face"; none: "Accent" }
    KnobLook { visible: al.key; arranger: al.arranger; label: "Hover"; key: "faceHover"; none: "Theme" }
    KnobLook { visible: al.key; arranger: al.arranger; label: "Press"; key: "facePress"; none: "Theme" }
    KnobLook { visible: al.key; arranger: al.arranger; label: "Glyph"; key: "glyphInk"; inks: true; none: "Theme" }
    KnobLook { visible: al.type === "scrub"; arranger: al.arranger; label: "Track"; key: "trackRole"; none: "Theme" }
}

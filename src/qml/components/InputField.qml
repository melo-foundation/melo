import QtQuick
import ".."
import "focusring.js" as FocusRings

// A single-line text field's box around the site's own TextInput (`textInput`): its face
// and edge by focus, the lines `inputFocus` and `inputLine` ask for, and the palette's
// selection colours. Not TextField: QtQuick.Controls' would win in a file importing it.
Surface {
    id: field
    property TextInput textInput: null
    // a search field: bare words under Theme.searchFields "bare"
    property bool searchBox: false
    readonly property bool bare: searchBox && Theme.bareSearch
    property string restRole: "input"
    property string focusRole: "inputFocus"
    property string restEdge: "border"
    property string focusEdge: "borderStrong"
    readonly property bool focused: textInput !== null && textInput.activeFocus
    // ring draws as edge while the palette sets no focusRing
    readonly property string focusStyle: Theme.inputFocusStyle === "ring" && !Theme.focusRingOn ? "edge" : Theme.inputFocusStyle

    role: bare ? "" : focused ? focusRole : restRole
    // under headerGrid at the grid's rule weight, as every other ruled cell
    borderWidth: bare ? 0 : Theme.headerGrid ? Theme.gridRule : 1
    // inputFocus::edge reaches a field whose face stays put on focus too; Surface would
    // take that face's own ::edge first, so the field paints it as a colour itself
    readonly property string focusEdgeKey: Theme.edgeKey("inputFocus", field)
    readonly property bool ownFocusEdge: focused && focusStyle === "edge" && focusEdgeKey.length > 0 && role !== "inputFocus"
    borderRole: ownFocusEdge ? "" : focused && focusStyle === "edge" ? (focusEdgeKey || focusEdge) : restEdge
    borderColor: ownFocusEdge ? Theme.roleColour(focusEdgeKey) : borderRColour

    // the focus ring: on keyboard focus while the theme sets one; on any focus under `ring`
    onFocusedChanged: if (focused && Theme.focusRingOn && (Theme.inputFocusStyle === "ring"
                          || FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null))) {
        const ring = FocusRings.sync(field, () => field.focused, () => field.radius)
        if (ring) ring.always = Qt.binding(() => Theme.inputFocusStyle === "ring")
    }

    readonly property string lineKey: Theme.scoped("inputLine", field)
    readonly property bool lineSet: Theme.p[lineKey] !== undefined
    Loader {
        anchors.fill: parent
        active: field.focusStyle === "underline" || field.lineSet
        sourceComponent: Item {
            Loader {
                anchors.fill: parent
                active: field.lineSet
                sourceComponent: Item {
                    Surface {
                        objectName: "inputLine"
                        role: "inputLine"
                        anchors.bottom: parent.bottom
                        width: parent.width; height: 1
                    }
                }
            }
            Loader {
                anchors.fill: parent
                active: field.focusStyle === "underline"
                sourceComponent: Item {
                    Surface {
                        objectName: "inputFocusLine"
                        role: "inputFocusLine"
                        anchors.bottom: parent.bottom
                        height: 2
                        width: field.focused ? parent.width : 0
                        x: (parent.width - width) / 2
                        visible: width > 0
                        Behavior on width {
                            NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
                        }
                    }
                }
            }
        }
    }

    // unset leaves the input's own colours (Qt's, or the site's)
    readonly property string selKey: Theme.scoped("selection", field)
    readonly property string selInkKey: Theme.scoped("textOnSelection", field)
    Binding {
        target: field.textInput; property: "selectionColor"
        when: field.textInput !== null && Theme.p[field.selKey] !== undefined
        value: Theme.roleColour(field.selKey)
        restoreMode: Binding.RestoreBindingOrValue
    }
    Binding {
        target: field.textInput; property: "selectedTextColor"
        when: field.textInput !== null && Theme.p[field.selInkKey] !== undefined
        value: Theme.inkColour(field.selInkKey)
        restoreMode: Binding.RestoreBindingOrValue
    }
}

import QtQuick

Item {
    function snapshot(): var { return null }
    function restore(kept: var) {}
    function settle(): bool { return true }
}

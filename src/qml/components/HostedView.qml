import QtQuick

// A view a ViewHost can give back on Low and build again as it was. A view that keeps
// nothing leaves these as they are and is never given back.
Item {
    // what to keep, or null: not now (a load still on its way) or never
    function snapshot(): var { return null }
    // put back what snapshot() kept, on a view just built
    function restore(kept: var) {}
    // true once the view is laid out at the place restore() asked for
    function settle(): bool { return true }
}

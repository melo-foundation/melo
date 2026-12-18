.pragma library
function chain(scope, actions) {
    const body = [], tail = []
    const walk = (it, into) => {
        if (!it.visible || !it.enabled) return
        if (it.activeFocusOnTab) into.push(it)
        const kids = it.children
        for (let i = 0; i < kids.length; ++i) walk(kids[i], it === actions ? tail : into)
    }
    walk(scope, body)
    const first = tail.filter((b) => b.primary === true)
    return body.concat(first, tail.filter((b) => b.primary !== true))
}

function move(scope, actions, from, forward) {
    if (!scope) return false
    const c = chain(scope, actions)
    if (c.length === 0) return false
    let at = -1
    for (let it = from; it && at < 0; it = it.parent) at = c.indexOf(it)
    const to = at < 0 ? (forward ? 0 : c.length - 1) : (at + (forward ? 1 : -1) + c.length) % c.length
    c[to].forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
    return true
}

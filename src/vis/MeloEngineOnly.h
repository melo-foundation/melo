#pragma once
#include <QQmlEngine>
#include <QQuickItem>
#include <QSet>
#include <cstdio>

inline QQmlEngine*& meloOwnEngine() {
    static QQmlEngine* e = nullptr;
    return e;
}

inline QSet<QQmlEngine*>& meloSceneEngines() {
    static QSet<QQmlEngine*> s;
    return s;
}
inline bool meloMainEngine(QQuickItem* item) {
    QQmlEngine* mine = qmlEngine(item);
    return !mine || !meloOwnEngine() || mine == meloOwnEngine();
}

inline bool meloEngineOwns(QQuickItem* item, const char* typeName, bool drawing = false) {
    if (meloMainEngine(item)) return true;
    if (drawing && meloSceneEngines().contains(qmlEngine(item))) return true;
    std::fprintf(stderr,
                 "[melo] refusing Melo.%s: `import Melo 1.0` is melo's own QML, "
                 "not a plugin's — the type registry is process-global and the "
                 "plugin import path does not gate it\n", typeName);
    item->setVisible(false);
    item->setEnabled(false);
    return false;
}

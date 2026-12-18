#pragma once
#include <QFileInfo>
#include <QStringList>

inline bool shippedTheme(const QString& id) {
    return QFileInfo::exists(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/") + id + QStringLiteral("/theme.json"));
}
inline QStringList shippedThemes(const QStringList& ids) {
    QStringList out;
    for (const QString& id : ids) if (shippedTheme(id)) out << id;
    return out;
}
#define SKIP_UNLESS_SHIPPED(id) do { if (!shippedTheme(QStringLiteral(id))) QSKIP(id " is not in this tree"); } while (0)

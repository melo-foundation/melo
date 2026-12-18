#pragma once
#include <QJsonObject>
#include <QJsonValue>
#include <QString>
#include <QVariantMap>
#include <functional>

#ifdef Q_OS_WIN
QString processCreationTime(qint64 pid);
QVariantMap processStartsSnapshot();
#else
inline QString processCreationTime(qint64) { return {}; }
inline QVariantMap processStartsSnapshot() { return {}; }
#endif

inline QJsonObject withProcessStarts(QJsonObject params,
                                     const std::function<QVariantMap()>& read = processStartsSnapshot) {
    const QVariantMap snapshot = read();
    if (!snapshot.isEmpty()) params.insert(QStringLiteral("processStarts"), QJsonObject::fromVariantMap(snapshot));
    return params;
}

inline QJsonObject browserStartParams(const QString& method, const QJsonValue& result,
                                      const std::function<QString(qint64)>& read = processCreationTime) {
    if (method != QLatin1String("signin/start")) return {};
    const qint64 pid = qint64(result.toObject().value(QStringLiteral("browserPid")).toDouble());
    if (pid <= 0) return {};
    const QString start = read(pid);
    if (start.isEmpty()) return {};
    return {{QStringLiteral("pid"), pid}, {QStringLiteral("start"), start}};
}

#pragma once
#include "Keyring.h"

#include <QJsonObject>
#include <QObject>
#include <QSet>
#include <QStringList>
#include <functional>
#include <utility>
#include <memory>

class PluginSecrets : public QObject {
    Q_OBJECT
public:
    using Send = std::function<void(const QString& method, const QJsonObject& params)>;
    PluginSecrets(std::unique_ptr<Keyring> keyring, Send send, QObject* parent = nullptr);

    void onNotification(const QString& method, const QJsonObject& params);
    void adoptMissing(const Keyring::Values& values, std::function<void(int)> done);
    static Keyring::Values reslotted(const Keyring::Values& values, const QHash<QString, QString>& bySlot);

private:
    enum class State { Unread, Reading, Ok, None };
    void load(const QJsonObject& migrate);
    void finishLoad(const QJsonObject& migrate);
    void set(const QString& account, const QString& value);
    void failed(Keyring::Result r, const QString& account);
    void answer(const QStringList& saved);
    void adoptNow(const Keyring::Values& values, const std::function<void(int)>& done);

    std::unique_ptr<Keyring> keyring_;
    Send send_;
    State state_ = State::Unread;
    Keyring::Values session_;
    QSet<QString> unsaved_;
    QList<QJsonObject> waiting_;
    QList<std::pair<Keyring::Values, std::function<void(int)>>> adopting_;
};

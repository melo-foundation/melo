#pragma once
#include "Keyring.h"

#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusObjectPath>
#include <QDBusVariant>
#include <QObject>
#include <QTimer>
#include <deque>

class SecretServiceKeyring : public QObject, public Keyring {
    Q_OBJECT
public:
    explicit SecretServiceKeyring(QString scope, const QDBusConnection& bus = QDBusConnection::sessionBus(),
                                  int callMs = 5000, QObject* parent = nullptr);
    void readAll(std::function<void(Result, const Values&)> done) override;
    void write(const QString& account, const QString& value, std::function<void(Result)> done) override;

private slots:
    void promptCompleted(bool dismissed, const QDBusVariant& result);

private:
    using Next = std::function<void()>;
    using Paths = QList<QDBusObjectPath>;
    using Then = std::function<void(Result)>;
    void enqueue(std::function<void(Next finish)> job);
    void runNext();
    void call(const QString& path, const QString& iface, const QString& method, const QVariantList& args,
              std::function<void(const QDBusMessage& reply)> then);
    Result failure(const char* what, const QDBusMessage& reply) const;
    void openSession(Then then);
    void prompt(const QDBusObjectPath& path, Then then);
    void unlock(const Paths& paths, Then then);
    void search(const QMap<QString, QString>& attrs, std::function<void(Result, const Paths&)> then);
    void readItems(Paths items, std::shared_ptr<Values> out, Then then);
    void store(const QString& account, const QString& value, Then then);
    void create(const QString& account, const QString& value, Then then);
    void remove(const QString& account, Then then);
    void deleteItems(Paths items, Then then);
    QMap<QString, QString> attrs(const QString& account = {}) const;

    QString scope_;
    QDBusConnection bus_;
    int callMs_;
    QDBusObjectPath session_;
    std::deque<std::function<void(Next)>> jobs_;
    bool running_ = false;
    QString promptPath_;
    Then promptDone_;
    QTimer promptTimer_;
};

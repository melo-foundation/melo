#pragma once
#include <QObject>
#include <QJsonObject>
#include <QJsonValue>
#include <QHash>
#include <functional>
#include <memory>

class SidecarProcess;
class QTimer;

class RpcCall : public QObject {
    Q_OBJECT
signals:
    void finished(const QJsonValue& result);
    void failed(int code, const QString& message, const QJsonValue& data);
    void prepared(std::shared_ptr<void> value);
    friend class RpcClient;
};

class RpcClient : public QObject {
    Q_OBJECT
public:
    explicit RpcClient(SidecarProcess* proc, QObject* parent = nullptr);

    RpcCall* call(const QString& method, const QJsonObject& params = {}, int timeoutMs = 30000);
    int inFlight() const { return int(pending_.size()); }
    using Prepare = std::function<std::shared_ptr<void>(const QJsonValue& result)>;
    RpcCall* callPrepared(const QString& method, const QJsonObject& params, Prepare prepare,
                          int timeoutMs = 30000);

signals:
    void notification(const QString& method, const QJsonObject& params);

private:
    void onLine(const QByteArray& line);
    void failAll(const QString& reason);

    SidecarProcess* proc_;
    QHash<qint64, RpcCall*> pending_;
    QHash<qint64, Prepare> prepare_;
    qint64 nextId_ = 1;
};

#pragma once
#include <QObject>
#include <QJsonObject>
#include <QJsonValue>
#include <QHash>
#include <functional>
#include <memory>

class SidecarProcess;
class QTimer;

// One in-flight JSON-RPC call. Self-deletes after finished/failed fires.
class RpcCall : public QObject {
    Q_OBJECT
signals:
    void finished(const QJsonValue& result);
    void failed(int code, const QString& message);
    // a callPrepared reply: what its prepare made of the result, off the GUI thread
    void prepared(std::shared_ptr<void> value);
    friend class RpcClient;
};

// JSON-RPC 2.0 client over a SidecarProcess. Rejects all in-flight calls when
// the process dies; caller (SidecarService) re-initializes on restart.
class RpcClient : public QObject {
    Q_OBJECT
public:
    explicit RpcClient(SidecarProcess* proc, QObject* parent = nullptr);

    RpcCall* call(const QString& method, const QJsonObject& params = {}, int timeoutMs = 30000);
    int inFlight() const { return int(pending_.size()); }
    // the reply line is parsed and handed to prepare on a pool thread; prepared() carries what
    // it returns, on the caller's thread. For replies too big to parse on the GUI thread.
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

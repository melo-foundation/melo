#include "RpcClient.h"
#include "SidecarProcess.h"

#include <QJsonDocument>
#include <QThreadPool>
#include <QTimer>

RpcClient::RpcClient(SidecarProcess* proc, QObject* parent)
    : QObject(parent), proc_(proc) {
    connect(proc_, &SidecarProcess::lineReceived, this, &RpcClient::onLine);
    connect(proc_, &SidecarProcess::started, this, [this] { failAll("sidecar restarted"); });
    connect(proc_, &SidecarProcess::permanentlyFailed, this,
            [this](const QString& r) { failAll(r); });
}

RpcCall* RpcClient::call(const QString& method, const QJsonObject& params, int timeoutMs) {
    auto* rpcCall = new RpcCall;
    const qint64 id = nextId_++;
    pending_.insert(id, rpcCall);

    QJsonObject msg{
        {"jsonrpc", "2.0"},
        {"id", id},
        {"method", method},
        {"params", params},
    };
    proc_->sendLine(QJsonDocument(msg).toJson(QJsonDocument::Compact));

    auto* timer = new QTimer(rpcCall);
    timer->setSingleShot(true);
    connect(timer, &QTimer::timeout, rpcCall, [this, id, rpcCall] {
        if (pending_.remove(id)) {
            emit rpcCall->failed(-32001, "timeout");
            rpcCall->deleteLater();
        }
    });
    timer->start(timeoutMs);
    return rpcCall;
}

RpcCall* RpcClient::callPrepared(const QString& method, const QJsonObject& params, Prepare prepare,
                                 int timeoutMs) {
    const qint64 id = nextId_;
    RpcCall* c = call(method, params, timeoutMs);
    prepare_.insert(id, std::move(prepare));
    connect(c, &QObject::destroyed, this, [this, id] { prepare_.remove(id); });
    return c;
}

// the id of a reply line as the sidecar writes it ({"jsonrpc":"2.0","id":N,...}), or -1
static qint64 replyId(const QByteArray& line) {
    static const QByteArray head = QByteArrayLiteral("{\"jsonrpc\":\"2.0\",\"id\":");
    if (!line.startsWith(head)) return -1;
    qint64 id = 0;
    int i = int(head.size());
    if (i >= line.size() || line[i] < '0' || line[i] > '9') return -1;
    for (; i < line.size() && line[i] >= '0' && line[i] <= '9'; ++i) id = id * 10 + (line[i] - '0');
    return id;
}

void RpcClient::onLine(const QByteArray& line) {
    if (!prepare_.isEmpty()) {
        const qint64 id = replyId(line);
        if (id >= 0 && prepare_.contains(id)) {
            Prepare prepare = prepare_.take(id);
            RpcCall* c = pending_.take(id);
            if (!c) return;   // already timed out
            QThreadPool::globalInstance()->start([line, prepare = std::move(prepare), c] {
                QJsonParseError err;
                const QJsonObject msg = QJsonDocument::fromJson(line, &err).object();
                if (err.error != QJsonParseError::NoError || msg.contains("error")) {
                    const QJsonObject e = msg["error"].toObject();
                    const int code = err.error != QJsonParseError::NoError ? -32700 : e["code"].toInt();
                    const QString m = err.error != QJsonParseError::NoError ? err.errorString() : e["message"].toString();
                    QMetaObject::invokeMethod(c, [c, code, m] { emit c->failed(code, m); c->deleteLater(); },
                                              Qt::QueuedConnection);
                    return;
                }
                std::shared_ptr<void> v = prepare(msg["result"]);
                QMetaObject::invokeMethod(c, [c, v] { emit c->prepared(v); c->deleteLater(); },
                                          Qt::QueuedConnection);
            });
            return;
        }
    }
    QJsonParseError err;
    const QJsonDocument doc = QJsonDocument::fromJson(line, &err);
    if (err.error != QJsonParseError::NoError || !doc.isObject()) return;
    const QJsonObject msg = doc.object();

    if (!msg.contains("id")) {   // notification
        emit notification(msg["method"].toString(), msg["params"].toObject());
        return;
    }
    // ids are the integers call() sent; anything else (1.5, 1e300, a string) answers none
    const qint64 id = msg["id"].toInteger(-1);
    RpcCall* rpcCall = pending_.take(id);
    if (!rpcCall) return;   // already timed out
    if (msg.contains("error")) {
        const QJsonObject e = msg["error"].toObject();
        emit rpcCall->failed(e["code"].toInt(), e["message"].toString());
    } else {
        emit rpcCall->finished(msg["result"]);
    }
    rpcCall->deleteLater();
}

void RpcClient::failAll(const QString& reason) {
    const auto calls = pending_;
    pending_.clear();
    for (RpcCall* c : calls) {
        emit c->failed(-32002, "SidecarDied: " + reason);
        c->deleteLater();
    }
}

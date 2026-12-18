#pragma once
#include <QElapsedTimer>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QUrl>
#include <memory>

inline void keepPictureConnection(QNetworkRequest& req) {
    req.setAttribute(QNetworkRequest::ConnectionCacheExpiryTimeoutSecondsAttribute, 600);
}

inline void logSlowPicture(QNetworkReply* reply) {
    struct Times { QElapsedTimer total; qint64 connecting = -1; qint64 sent = -1; };
    auto t = std::make_shared<Times>();
    t->total.start();
    QObject::connect(reply, &QNetworkReply::socketStartedConnecting, reply,
                     [t] { if (t->connecting < 0) t->connecting = t->total.elapsed(); });
    QObject::connect(reply, &QNetworkReply::requestSent, reply,
                     [t] { if (t->sent < 0) t->sent = t->total.elapsed(); });
    QObject::connect(reply, &QNetworkReply::finished, reply, [reply, t] {
        const qint64 ms = t->total.elapsed();
        if (ms < 2000) return;
        const QByteArray host = reply->url().host().toUtf8();
        if (t->connecting >= 0 && t->sent >= 0)
            qInfo("[picture] slow %s %lld ms, new connection, request sent at %lld ms", host.constData(), ms,
                  t->sent);
        else
            qInfo("[picture] slow %s %lld ms, %s", host.constData(), ms,
                  t->connecting >= 0 ? "new connection" : "open connection");
    });
}

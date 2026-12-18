#pragma once
#include <QHostAddress>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QUrl>
#include <memory>

inline bool pictureRedirectAllowed(const QUrl& from, const QUrl& to) {
    const int port = from.scheme() == QLatin1String("https") ? 443 : 80;
    if (to.scheme() == from.scheme() && to.host() == from.host() && to.port(port) == from.port(port)) return true;
    if (to.scheme() != QLatin1String("https")) return false;
    QString h = to.host().toLower();
    if (!QHostAddress(h).isNull()) return false;
    if (h.endsWith(QLatin1Char('.'))) h.chop(1);
    if (!h.contains(QLatin1Char('.')) || h == QLatin1String("localhost")) return false;
    for (const char* local : {".localhost", ".lan", ".local", ".internal", ".home.arpa"})
        if (h.endsWith(QLatin1String(local))) return false;
    return true;
}

inline void guardPictureRedirects(QNetworkReply* reply) {
    auto at = std::make_shared<QUrl>(reply->request().url());
    QObject::connect(reply, &QNetworkReply::redirected, reply, [reply, at](const QUrl& to) {
        const QUrl next = at->resolved(to);
        if (!pictureRedirectAllowed(*at, next)) { reply->abort(); return; }
        *at = next;
        emit reply->redirectAllowed();
    });
}

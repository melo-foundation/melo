#include "PictureSigner.h"

#include <QJsonObject>
#include <QMetaObject>

namespace {

class SignJob : public QObject {
    Q_OBJECT
signals:
    void done(const QString& signedUrl);
};

int portOf(const QUrl& u) {
    return u.port(u.scheme() == QLatin1String("https") ? 443 : 80);
}

}

void PictureSigner::setServers(const QJsonArray& servers) {
    QList<Server> next;
    for (const QJsonValue& v : servers) {
        const QJsonObject o = v.toObject();
        const QString id = o.value(QStringLiteral("sourceId")).toString();
        const QString host = o.value(QStringLiteral("host")).toString().toLower();
        const int port = o.value(QStringLiteral("port")).toInt();
        if (!id.isEmpty() && !host.isEmpty() && port > 0) next.append({id, host, port});
    }
    {
        QMutexLocker lock(&mutex_);
        servers_ = next;
    }
    ++revision_;
    emit serversChanged();
}

QString PictureSigner::sourceFor(const QUrl& url) const {
    if (url.scheme() != QLatin1String("http") && url.scheme() != QLatin1String("https")) return {};
    const QString host = url.host(QUrl::EncodeUnicode).toLower();
    const int port = portOf(url);
    QMutexLocker lock(&mutex_);
    for (const Server& s : servers_)
        if (s.host == host && s.port == port) return s.sourceId;
    return {};
}

void PictureSigner::sign(const QString& sourceId, const QString& url, QObject* receiver,
                         std::function<void(const QString&)> done) {
    auto* job = new SignJob;
    QObject::connect(job, &SignJob::done, receiver, [done = std::move(done)](const QString& s) { done(s); },
                     Qt::QueuedConnection);
    job->moveToThread(thread());
    QMetaObject::invokeMethod(this, [this, job, sourceId, url] {
        auto finish = [job](const QString& s) { emit job->done(s); job->deleteLater(); };
        if (!signFn_) { finish(QString()); return; }
        signFn_(sourceId, url, [this, finish, sourceId](const QString& s) {
            finish(sourceFor(QUrl(s)) == sourceId ? s : QString());
        });
    }, Qt::QueuedConnection);
}

QString PictureSigner::shareable(const QString& thumbnail) const {
    if (thumbnail.isEmpty()) return {};
    if (thumbnail.startsWith(QLatin1Char('/'))) return QUrl::fromLocalFile(thumbnail).toString();
    return sourceFor(QUrl(thumbnail)).isEmpty() ? thumbnail : QString();
}

#include "PictureSigner.moc"

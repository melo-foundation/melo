#pragma once

#include <QJsonArray>
#include <QList>
#include <QMutex>
#include <QObject>
#include <QString>
#include <QUrl>
#include <functional>

class PictureSigner : public QObject {
    Q_OBJECT
    Q_PROPERTY(int revision READ revision NOTIFY serversChanged)
public:
    using SignFn = std::function<void(const QString& sourceId, const QString& url,
                                      std::function<void(const QString& signedUrl)> done)>;

    explicit PictureSigner(QObject* parent = nullptr) : QObject(parent) {}

    void setSignFn(SignFn f) { signFn_ = std::move(f); }
    void setServers(const QJsonArray& servers);
    int revision() const { return revision_; }

    QString sourceFor(const QUrl& url) const;
    Q_INVOKABLE bool signs(const QString& url) const { return !sourceFor(QUrl(url)).isEmpty(); }

    void sign(const QString& sourceId, const QString& url, QObject* receiver,
              std::function<void(const QString& signedUrl)> done);

    QString shareable(const QString& thumbnail) const;

signals:
    void serversChanged();

private:
    struct Server { QString sourceId; QString host; int port; };
    mutable QMutex mutex_;
    QList<Server> servers_;
    int revision_ = 0;
    SignFn signFn_;
};

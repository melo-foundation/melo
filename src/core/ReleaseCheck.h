#pragma once
#include <QObject>
#include <QString>
#include <QTimer>
#include <QUrl>
#include <QVariantList>
#include <QVersionNumber>
#include "UpdateChannel.h"
#include <functional>

class QNetworkAccessManager;

class ReleaseCheck : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool supported READ supported CONSTANT)
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString version READ version NOTIFY changed)
    Q_PROPERTY(QString notesUrl READ notesUrl NOTIFY changed)
    Q_PROPERTY(bool canUpdate READ canUpdate CONSTANT)
    Q_PROPERTY(bool opensPage READ opensPage CONSTANT)
    Q_PROPERTY(qint64 fetched READ zero CONSTANT)
    Q_PROPERTY(qint64 total READ zero CONSTANT)
    Q_PROPERTY(QString error READ none CONSTANT)
    Q_PROPERTY(QString errorKind READ none CONSTANT)
    Q_PROPERTY(QString errorDetail READ none CONSTANT)
    Q_PROPERTY(QVariantList notes READ notes NOTIFY notesChanged)
    Q_PROPERTY(bool checking READ checking NOTIFY checkingChanged)
    Q_PROPERTY(QString checkResult READ checkResult NOTIFY checkingChanged)
    Q_PROPERTY(bool leavesPreview READ leavesPreview NOTIFY changed)
    Q_PROPERTY(QString previousVersion READ none CONSTANT)

public:
    struct Offer {
        QString tag;
        QString label;
        QString url;
        QVariantList notes;
        bool leavesPreview = false;
    };
    static Offer offers(const QByteArray& releasesJson, const QString& current, const QString& asset,
                        qint64 buildEpoch = 0, qint64 previewEpoch = 0);
    static bool needsPreviewDate(const QByteArray& releasesJson, const QString& current, const QString& asset);
    static QVersionNumber tagVersion(const QString& tag);
    static bool releasePage(const QUrl& url);

    static constexpr qint64 kIntervalMs = 24 * 60 * 60 * 1000;
    static constexpr int kTickMs = 10 * 60 * 1000;
    static constexpr int kFirstCheckMs = 5000;
    static constexpr qint64 kMaxBytes = 16 << 20;

    explicit ReleaseCheck(QObject* parent = nullptr);

    bool supported() const { return true; }
    QString state() const { return state_; }
    QString version() const { return version_; }
    QString notesUrl() const { return url_; }
    bool canUpdate() const { return true; }
    bool opensPage() const { return true; }
    qint64 zero() const { return 0; }
    QString none() const { return {}; }
    QVariantList notes() const { return notes_; }
    bool checking() const { return checking_; }
    QString checkResult() const { return checkResult_; }
    bool leavesPreview() const { return leavesPreview_ && state_ == QLatin1String("available"); }

    void setEnabled(bool on);
    void setReleasesUrl(const QUrl& url) { releasesUrl_ = url; }
    void setAsset(const QString& name) { asset_ = name; }
    void setCurrentVersion(const QString& v) { current_ = v; }
    void setBuildEpoch(qint64 secs) { buildEpoch_ = secs; }
    void setCommitUrl(const QUrl& url) { commitUrl_ = url; }
    void setSkipped(const QString& tag) { skipped_ = tag; }
    void setLaterUntil(qint64 ms) { laterUntilMs_ = ms; }
    void setOpenUrl(std::function<void(const QUrl&)> open) { open_ = std::move(open); }

    Q_INVOKABLE void check();
    Q_INVOKABLE void checkNow();
    Q_INVOKABLE void skip();
    Q_INVOKABLE void later();
    Q_INVOKABLE void update();
    Q_INVOKABLE void restart() {}
    Q_INVOKABLE void retry() { checkNow(); }
    Q_INVOKABLE void rollBack() {}

signals:
    void changed();
    void progressChanged();
    void checkDone();
    void notesChanged();
    void offerFound();
    void checkingChanged();
    void remember(const QString& key, const QVariant& value);

private:
    void finish(const QString& result);
    void offer(const Offer& o);
    void setState(const QString& s);

    QNetworkAccessManager* nam_ = nullptr;
    QTimer tick_;
    QUrl releasesUrl_, commitUrl_;
    qint64 buildEpoch_ = 0;
    bool leavesPreview_ = false;
    QString asset_;
    QString current_;
    QString state_, version_, url_, tag_, checkResult_, skipped_, announced_;
    QVariantList notes_;
    qint64 laterUntilMs_ = 0, lastCheckMs_ = 0;
    bool enabled_ = false, checking_ = false, manual_ = false;
    std::function<void(const QUrl&)> open_;
};

#pragma once
#include <QObject>
#include <QString>
#include <QTimer>
#include <QUrl>
#include <QVariantList>
#include <QVersionNumber>
#include <functional>

class QNetworkAccessManager;

// Where melo cannot update itself (Windows): offers the releases above the running
// one that carry the installer, as AppImageUpdater offers its own; Update opens the
// release page. The same QML surface as AppImageUpdater.
class ReleaseCheck : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool supported READ supported CONSTANT)
    // "" | "available"
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString version READ version NOTIFY changed)
    Q_PROPERTY(QString notesUrl READ notesUrl NOTIFY changed)
    Q_PROPERTY(bool canUpdate READ canUpdate CONSTANT)
    // Update opens the release page instead of downloading
    Q_PROPERTY(bool opensPage READ opensPage CONSTANT)
    Q_PROPERTY(qint64 fetched READ zero CONSTANT)
    Q_PROPERTY(qint64 total READ zero CONSTANT)
    Q_PROPERTY(QString error READ none CONSTANT)
    Q_PROPERTY(QString errorKind READ none CONSTANT)
    Q_PROPERTY(QString errorDetail READ none CONSTANT)
    Q_PROPERTY(QVariantList notes READ notes NOTIFY notesChanged)
    Q_PROPERTY(bool checking READ checking NOTIFY checkingChanged)
    // the last check's answer: "" | "current" | "available" | "failed"
    Q_PROPERTY(QString checkResult READ checkResult NOTIFY checkingChanged)

public:
    struct Offer {
        QString tag;
        QString label;
        QString url;
        QVariantList notes;   // every offered release, newest first
    };
    // the releases in GitHub's list above `current` with an asset named `asset`;
    // drafts and prereleases left out. No tag when there is none.
    static Offer offers(const QByteArray& releasesJson, const QString& current, const QString& asset);
    // 0.N.P from alpha-N(.P), X.Y.Z from vX.Y.Z; null for a named channel
    static QVersionNumber tagVersion(const QString& tag);
    // what Update may open: a page under https://github.com/melo-foundation/melo/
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

    void setEnabled(bool on);
    void setReleasesUrl(const QUrl& url) { releasesUrl_ = url; }
    void setAsset(const QString& name) { asset_ = name; }
    void setCurrentVersion(const QString& v) { current_ = v; }
    void setSkipped(const QString& tag) { skipped_ = tag; }
    void setLaterUntil(qint64 ms) { laterUntilMs_ = ms; }
    // what update() opens; QDesktopServices by default (tests record it)
    void setOpenUrl(std::function<void(const QUrl&)> open) { open_ = std::move(open); }

    Q_INVOKABLE void check();
    Q_INVOKABLE void checkNow();
    Q_INVOKABLE void skip();
    Q_INVOKABLE void later();
    Q_INVOKABLE void update();
    Q_INVOKABLE void restart() {}
    Q_INVOKABLE void retry() { checkNow(); }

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
    void setState(const QString& s);

    QNetworkAccessManager* nam_ = nullptr;
    QTimer tick_;
    QUrl releasesUrl_;
    QString asset_;
    QString current_;
    QString state_, version_, url_, tag_, checkResult_, skipped_, announced_;
    QVariantList notes_;
    qint64 laterUntilMs_ = 0, lastCheckMs_ = 0;
    bool enabled_ = false, checking_ = false, manual_ = false;
    std::function<void(const QUrl&)> open_;
};

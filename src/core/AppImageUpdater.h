#pragma once
#include "AppImageInfo.h"
#include "UpdateChannel.h"
#include "UpdateRollback.h"
#include "Zsync.h"
#include "ZsyncJob.h"

#include <QObject>
#include <QPointer>
#include <QTimer>
#include <QUrl>
#include <QVariantList>
#include <QVersionNumber>
#include <functional>
#include <memory>
#include <optional>

class QNetworkAccessManager;
class QNetworkReply;
class QNetworkRequest;
class QThread;

class AppImageUpdater : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool supported READ supported CONSTANT)
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString version READ version NOTIFY changed)
    Q_PROPERTY(QString notesUrl READ notesUrl NOTIFY changed)
    Q_PROPERTY(bool canUpdate READ canUpdate NOTIFY changed)
    Q_PROPERTY(qint64 fetched READ fetched NOTIFY progressChanged)
    Q_PROPERTY(qint64 total READ total NOTIFY progressChanged)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(QString errorKind READ errorKind NOTIFY changed)
    Q_PROPERTY(QString errorDetail READ errorDetail NOTIFY changed)
    Q_PROPERTY(QVariantList notes READ notes NOTIFY notesChanged)
    Q_PROPERTY(bool checking READ checking NOTIFY checkingChanged)
    Q_PROPERTY(QString checkResult READ checkResult NOTIFY checkingChanged)
    Q_PROPERTY(bool leavesPreview READ leavesPreview NOTIFY changed)
    Q_PROPERTY(QString previousVersion READ previousVersion NOTIFY changed)

public:
    explicit AppImageUpdater(const QString& appImage, QObject* parent = nullptr);
    ~AppImageUpdater() override;

    static QString runningAppImage();
    static bool differs(const QByteArray& localSha1Hex, const QByteArray& remoteSha1Hex) {
        return !remoteSha1Hex.isEmpty() && localSha1Hex.toLower() != remoteSha1Hex.toLower();
    }
    static bool offered(const QString& tag, const QString& current,
                        const QByteArray& localSha1Hex, const QByteArray& remoteSha1Hex);
    static QStringList relaunchArgs(const QStringList& args);
    static QVersionNumber tagVersion(const QString& tag);
    static constexpr qint64 kIntervalMs = 24 * 60 * 60 * 1000;
    static constexpr int kTickMs = 10 * 60 * 1000;
    static constexpr int kFirstCheckMs = 5000;
    static constexpr qint64 kMaxReleaseBytes = 4 << 20;
    static constexpr qint64 kNoLockStaleMs = qint64(7) * 24 * 60 * 60 * 1000;

    bool supported() const { return info_.valid(); }
    QString state() const { return state_; }
    QString version() const { return version_; }
    QString notesUrl() const { return notesUrl_; }
    bool canUpdate() const;
    qint64 fetched() const { return fetched_; }
    qint64 total() const { return total_; }
    QString error() const { return error_; }
    QString errorKind() const { return errorKind_; }
    QString errorDetail() const { return errorDetail_; }
    QVariantList notes() const { return notes_; }
    bool checking() const { return checking_; }
    QString checkResult() const { return checkResult_; }
    QString offeredTag() const { return tag_; }
    bool leavesPreview() const { return leavesPreview_; }
    const appimage::UpdateInfo& updateInfo() const { return info_; }
    QString stagedPath() const;
    QString previousVersion() const { return rollback_ ? rollback_->previousLabel() : QString(); }

    void setStateDir(const QString& dir);
    void markStarted() { if (rollback_) rollback_->started(); }
    static bool start(const QString& appImage);

    void setEnabled(bool on);
    void setApiUrl(const QUrl& url) {
        apiUrl_ = url;
        releasesUrl_ = url.resolved(QUrl(QStringLiteral("releases")));
        latestUrl_ = url.resolved(QUrl(QStringLiteral("latest")));
        commitUrl_ = url.resolved(QUrl(QStringLiteral("commits/") + info_.channel));
    }
    void setReleasesUrl(const QUrl& url) { releasesUrl_ = url; }
    void setSkipped(const QString& tag) { skipped_ = tag; }
    void setLaterUntil(qint64 ms) { laterUntilMs_ = ms; }
    void setQuit(std::function<void()> quit) { quit_ = std::move(quit); }
    void setCurrentVersion(const QString& v) { current_ = v; }
    void setBuildEpoch(qint64 secs) { buildEpoch_ = secs; }
    void setTransferTimeout(int ms);

    Q_INVOKABLE void check();
    Q_INVOKABLE void checkNow();
    Q_INVOKABLE void skip();
    Q_INVOKABLE void later();
    Q_INVOKABLE void update();
    Q_INVOKABLE void restart();
    Q_INVOKABLE void retry();
    Q_INVOKABLE void rollBack();

    bool relaunchPending() const { return relaunch_; }
    bool relaunch() const;
    bool applyAtQuit();

signals:
    void changed();
    void progressChanged();
    void checkDone();
    void notesChanged();
    void offerFound();
    void checkingChanged();
    void remember(const QString& key, const QVariant& value);

private:
    void setState(const QString& s);
    void failWith(const QString& kind, const QString& detail);
    void onRelease(const QByteArray& json);
    void checkMainLine();
    void checkPreview();
    void withTagEpoch(const QString& tag, std::function<void(qint64)> then);
    void notNewer(const QString& why);
    void onControl(const QByteArray& bytes, const QUrl& from, const QString& tag,
                   const QString& name, const QString& html, const QVariantList& own);
    void withLocalSha1(std::function<void(QByteArray)> then);
    void checkFailed(const QString& why);
    void setChecking(bool on, const QString& result);
    void fetchNotes(const QVersionNumber& latest);
    bool swapIn();
    void removeStale();
    void dropStaged();
    void tick();
    QNetworkReply* get(const QNetworkRequest& req, qint64 cap);

    QString appImage_;
    appimage::UpdateInfo info_;
    QUrl apiUrl_, releasesUrl_, latestUrl_, commitUrl_;
    qint64 buildEpoch_ = 0, previewEpoch_ = 0;
    bool leavesPreview_ = false;
    QString tag_, skipped_, checkResult_;
    qint64 laterUntilMs_ = 0;
    bool manual_ = false;
    QString announced_;
    QVariantList notes_;
    bool enabled_ = false;
    bool checking_ = false;
    QTimer tick_;
    qint64 lastCheckMs_ = 0;
    QString current_;
    int timeoutMs_ = 30000;
    QNetworkAccessManager* nam_ = nullptr;
    QByteArray localSha1_;
    std::optional<zsync::Control> control_;
    QUrl controlUrl_;
    QString state_, version_, notesUrl_, error_, errorKind_, errorDetail_;
    qint64 fetched_ = 0, total_ = 0;
    QPointer<ZsyncJob> job_;
    QThread* jobThread_ = nullptr;
    QList<QThread*> hashThreads_;
    QString stagedPath_;
    int stagedFd_ = -1;
    bool staged_ = false;
    struct Ident { quint64 dev = 0, ino = 0; qint64 size = -1, mtimeNs = 0; } ident_;
    bool relaunch_ = false;
    std::function<void()> quit_;
    std::unique_ptr<UpdateRollback> rollback_;
};

#include "ReleaseCheck.h"
#include "AppImageInfo.h"
#include "../plugins/PluginJsGuard.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDesktopServices>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QRegularExpression>
#include <algorithm>
#include <cstdio>

namespace {
void logLine(const QString& s) {
    std::fprintf(stderr, "[update] %s\n", qPrintable(s));
    std::fflush(stderr);
}
}   // namespace

QVersionNumber ReleaseCheck::tagVersion(const QString& tag) {
    static const QRegularExpression alpha(QStringLiteral("^alpha-(\\d+)(?:\\.(\\d+))?$"));
    static const QRegularExpression semver(QStringLiteral("^v?(\\d+(?:\\.\\d+){1,2})$"));
    if (const auto m = alpha.match(tag); m.hasMatch())
        return QVersionNumber(0, m.captured(1).toInt(), m.captured(2).toInt());
    if (const auto m = semver.match(tag); m.hasMatch()) return QVersionNumber::fromString(m.captured(1));
    return {};
}

ReleaseCheck::Offer ReleaseCheck::offers(const QByteArray& json, const QString& current, const QString& asset) {
    const QVersionNumber cur = QVersionNumber::fromString(current);
    struct Found { QVersionNumber v; QString tag, label, url; QVariantMap notes; };
    QList<Found> found;
    for (const QJsonValue& v : QJsonDocument::fromJson(json).array()) {
        const QJsonObject rel = v.toObject();
        if (rel.value("draft").toBool() || rel.value("prerelease").toBool()) continue;
        const QString tag = rel.value("tag_name").toString();
        const QVersionNumber tv = tagVersion(tag);
        if (tv.isNull() || (!cur.isNull() && tv <= cur)) continue;
        const QJsonArray assets = rel.value("assets").toArray();
        if (!std::any_of(assets.begin(), assets.end(),
                         [&asset](const QJsonValue& a) { return a.toObject().value("name").toString() == asset; }))
            continue;
        const QString body = rel.value("body").toString();
        const QString label = appimage::versionLabel(tag, rel.value("name").toString());
        found.append({ tv, tag, label, rel.value("html_url").toString(),
                       { { "label", label },
                         { "date", rel.value("published_at").toString().left(10) },
                         { "body", appimage::safeMarkdown(appimage::withoutSecurityLine(body)) },
                         { "security", appimage::securityNotes(body) } } });
    }
    std::sort(found.begin(), found.end(), [](const Found& a, const Found& b) { return a.v > b.v; });
    Offer o;
    if (found.isEmpty()) return o;
    o.tag = found.first().tag;
    o.label = found.first().label;
    o.url = found.first().url;
    for (const Found& f : found) o.notes << f.notes;
    return o;
}

ReleaseCheck::ReleaseCheck(QObject* parent)
    : QObject(parent), nam_(new QNetworkAccessManager(this)),
      releasesUrl_(QStringLiteral("https://api.github.com/repos/melo-foundation/melo/releases?per_page=30")),
      asset_(QStringLiteral("melo-setup.exe")) {
#ifdef MELO_VERSION
    current_ = QStringLiteral(MELO_VERSION);
#endif
    open_ = [](const QUrl& u) { QDesktopServices::openUrl(u); };
    tick_.setInterval(kTickMs);
    connect(&tick_, &QTimer::timeout, this, [this] {
        if (lastCheckMs_ > QDateTime::currentMSecsSinceEpoch()) lastCheckMs_ = QDateTime::currentMSecsSinceEpoch() - kIntervalMs;
        if (enabled_ && QDateTime::currentMSecsSinceEpoch() - lastCheckMs_ >= kIntervalMs) check();
    });
}

void ReleaseCheck::setState(const QString& s) {
    if (state_ == s) return;
    state_ = s;
    emit changed();
}

void ReleaseCheck::setEnabled(bool on) {
    if (enabled_ == on) return;
    enabled_ = on;
    if (!on) {
        tick_.stop();
        if (state_ == QLatin1String("available")) setState({});
        return;
    }
    tick_.start();
    QTimer::singleShot(kFirstCheckMs, this, [this] { if (enabled_) check(); });
}

void ReleaseCheck::finish(const QString& result) {
    checking_ = false;
    checkResult_ = result;
    manual_ = false;
    emit checkingChanged();
    emit checkDone();
}

void ReleaseCheck::checkNow() {
    if (meloRefuseFromPlugin("Updater.checkNow")) return;
    manual_ = true;
    if (!checking_) check();
}

void ReleaseCheck::check() {
    if (meloRefuseFromPlugin("Updater.check")) return;
    if (checking_) return;
    checking_ = true;
    emit checkingChanged();
    lastCheckMs_ = QDateTime::currentMSecsSinceEpoch();
    logLine(QStringLiteral("checking ") + releasesUrl_.toString());
    QNetworkRequest req(releasesUrl_);
    req.setRawHeader("Accept", "application/vnd.github+json");
    req.setHeader(QNetworkRequest::UserAgentHeader, QByteArrayLiteral("melo"));
    req.setTransferTimeout(30000);
    QNetworkReply* r = nam_->get(req);
    connect(r, &QNetworkReply::downloadProgress, r, [r](qint64 got, qint64) { if (got > kMaxBytes) r->abort(); });
    connect(r, &QNetworkReply::finished, this, [this, r] {
        r->deleteLater();
        if (r->error() != QNetworkReply::NoError) {
            logLine(QStringLiteral("check failed: ") + r->errorString());
            return finish(QStringLiteral("failed"));
        }
        const Offer o = offers(r->readAll(), current_, asset_);
        if (o.tag.isEmpty()) {
            logLine(QStringLiteral("current: nothing above ") + current_ + QStringLiteral(" with ") + asset_);
            if (state_ == QLatin1String("available")) setState({});
            return finish(QStringLiteral("current"));
        }
        const bool held = !manual_ && (o.tag == skipped_ || QDateTime::currentMSecsSinceEpoch() < laterUntilMs_);
        tag_ = o.tag;
        version_ = o.label;
        url_ = o.url;
        notes_ = o.notes;
        emit notesChanged();
        logLine(QStringLiteral("%1 available%2").arg(o.label, held ? QStringLiteral(", held back") : QString()));
        const bool announce = !held && announced_ != o.tag;
        if (held) setState({});
        else setState(QStringLiteral("available"));
        emit changed();
        if (announce || (manual_ && !held)) {
            announced_ = o.tag;
            emit offerFound();
        }
        finish(QStringLiteral("available"));
    });
}

void ReleaseCheck::skip() {
    if (meloRefuseFromPlugin("Updater.skip")) return;
    if (state_ != QLatin1String("available") || tag_.isEmpty()) return;
    skipped_ = tag_;
    logLine(QStringLiteral("%1 skipped").arg(version_));
    emit remember(QStringLiteral("updateSkipped"), skipped_);
    setState({});
}

void ReleaseCheck::later() {
    if (meloRefuseFromPlugin("Updater.later")) return;
    if (state_ != QLatin1String("available")) return;
    laterUntilMs_ = (lastCheckMs_ ? lastCheckMs_ : QDateTime::currentMSecsSinceEpoch()) + kIntervalMs;
    announced_.clear();
    logLine(QStringLiteral("%1 later").arg(version_));
    emit remember(QStringLiteral("updateLaterUntil"), laterUntilMs_);
    setState({});
}

// the release page, where the installer is; the offer stands down until tomorrow's check
void ReleaseCheck::update() {
    if (meloRefuseFromPlugin("Updater.update")) return;
    if (state_ != QLatin1String("available") || url_.isEmpty()) return;
    const QUrl page = QUrl(url_, QUrl::StrictMode).adjusted(QUrl::NormalizePathSegments);
    if (!releasePage(page)) return logLine(QStringLiteral("not a melo release page, not opened: ") + url_);
    logLine(QStringLiteral("opening ") + page.toString());
    open_(page);
    later();
}

bool ReleaseCheck::releasePage(const QUrl& url) {
    return url.isValid() && url.scheme() == QLatin1String("https") && url.host() == QLatin1String("github.com")
        && url.port() == -1 && url.userInfo().isEmpty()
        && url.adjusted(QUrl::NormalizePathSegments).path().startsWith(QLatin1String("/melo-foundation/melo/"));
}

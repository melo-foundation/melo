#include "SidecarService.h"
#include "SidecarProcess.h"
#include "RpcClient.h"
#include "paths.h"
#include "../plugins/PluginJsGuard.h"

#include <QCoreApplication>
#include <QFileInfo>
#include <QDir>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QQmlEngine>
#include <QStandardPaths>
#include <QStyleHints>
#include <cstdio>

SidecarService::SidecarService(QObject* parent)
    : QObject(parent),
      proc_(new SidecarProcess(this)),
      rpc_(new RpcClient(proc_, this)) {
    connect(proc_, &SidecarProcess::started, this, &SidecarService::initialize);
    // The sidecar died. It is not ready again until initialize() has answered,
    // which is what sets ready_ back to true.
    connect(proc_, &SidecarProcess::exited, this, [this] {
        // a download dies with its process; a restart that needs one reports it again
        if (ytdlpState_ == QLatin1String("downloading")) setYtdlpStatus({}, 0, 0);
        setStreamStats({});   // the tally is the sidecar's, and dies with it
        if (!ready_) return;
        ready_ = false;
        emit readyChanged();
    });
    connect(proc_, &SidecarProcess::nodeMissing, this, &SidecarService::nodeMissing);
    connect(proc_, &SidecarProcess::permanentlyFailed, this, [this](const QString& r) {
        ready_ = false;
        emit readyChanged();
        emit rpcFailed("sidecar", r);
    });
    connect(rpc_, &RpcClient::notification, this,
            [this](const QString& method, const QJsonObject& params) {
        emit notified(method, params);
        if (method == "library/changed") emit libraryChanged();
        else if (method == "library/delta") emit libraryDelta(params);
        else if (method == "job/done")
            emit jobDone(params["jobId"].toString(), params["ok"].toBool(), params["result"].toObject());
        else if (method == "plugins/changed")
            emit pluginsChanged(params.value("plugins").toArray());
        else if (method == "plugins/settingsChanged")
            emit pluginSettingsChanged(params.value("id").toString());
        else if (method == "ytdlp/stale")
            emit ytdlpStale(params.value("message").toString());
        else if (method == "stream/dropped")
            emit streamDropped(params.value("url").toString(), params.value("at").toInteger());
        else if (method == "stream/resumed")
            emit streamResumed(params.value("url").toString());
        else if (method == "streams/stats")
            setStreamStats(params.value("line").toString());
        else if (method == "ytdlp/status")
            setYtdlpStatus(params.value("state").toString(),
                           params.value("received").toInteger(), params.value("total").toInteger());
    });
}

void SidecarService::setYtdlpStatus(const QString& state, qint64 received, qint64 total) {
    if (received != ytdlpReceived_ || total != ytdlpTotal_) {
        ytdlpReceived_ = received;
        ytdlpTotal_ = total;
        emit ytdlpProgressChanged();
    }
    if (state != ytdlpState_) { ytdlpState_ = state; emit ytdlpStateChanged(); }
}

void SidecarService::setStreamStats(const QString& line) {
    if (line == streamStats_) return;
    streamStats_ = line;
    emit streamStatsChanged();
}

int SidecarService::ytdlpTimeoutMs(int normalMs) const {
    // the sidecar gives the binary 300 s and each SHA2-256SUMS file 30 s
    return ytdlpState_ == QLatin1String("downloading") ? normalMs + 330000 : normalMs;
}

void SidecarService::start() {
    proc_->start();
}

RpcCall* SidecarService::call(const QString& method, const QJsonObject& params, int timeoutMs) {
    return rpc_->call(method, params, timeoutMs);
}

RpcCall* SidecarService::callPrepared(const QString& method, const QJsonObject& params,
                                      std::function<std::shared_ptr<void>(const QJsonValue&)> prepare,
                                      int timeoutMs) {
    return rpc_->callPrepared(method, params, std::move(prepare), timeoutMs);
}

void SidecarService::initialize() {
    const QString dataDir = meloConfigDir();
    const QString musicDir = QStandardPaths::writableLocation(QStandardPaths::MusicLocation);
#ifdef Q_OS_WIN
    // user-writable self-updating copy under the config dir, seeded from the
    // yt-dlp.exe bundled beside melo.exe (CI deploy)
    const QString ytdlp = meloConfigDir() + "/bin/yt-dlp.exe";
    const QString ytdlpSeed = meloAppDir() + "/yt-dlp.exe";
#else
    // Never seeded from PATH: a distro's yt-dlp can be months old and would
    // count as fresh for a day. The sidecar downloads the signed release.
    const QString shared = QDir::homePath() + "/.local/share/melo/bin/yt-dlp";
    // MELO_CONFIG_DIR: a test instance updates its own copy, never the user's binary
    const bool own = !qEnvironmentVariableIsEmpty("MELO_CONFIG_DIR");
    const QString ytdlp = own ? meloConfigDir() + "/bin/yt-dlp" : shared;
    const QString ytdlpSeed = own && QFileInfo::exists(shared) ? shared : QString();
#endif

    // The silence scan's ffmpeg: beside the binary in an install or AppImage,
    // the vendored build in a dev tree, else empty and the sidecar uses PATH.
#ifdef Q_OS_WIN
    QString ffmpeg = meloAppDir() + QStringLiteral("/ffmpeg.exe");
#else
    QString ffmpeg = meloAppDir() + QStringLiteral("/ffmpeg");
#endif
#ifdef MELO_DEV_FFMPEG
    if (!QFileInfo::exists(ffmpeg)) ffmpeg = QStringLiteral(MELO_DEV_FFMPEG);
#endif
    if (!QFileInfo(ffmpeg).isExecutable()) ffmpeg.clear();

    // The plugin sandbox launcher, found the way ffmpeg is. Empty keeps plugins
    // with a sidecar entry from starting on Linux and Windows.
    QString pluginBox;
#if defined(Q_OS_LINUX) || defined(Q_OS_WIN)
#ifdef Q_OS_WIN
    pluginBox = meloAppDir() + QStringLiteral("/melo-plugin-box.exe");
#else
    pluginBox = meloAppDir() + QStringLiteral("/melo-plugin-box");
#endif
#ifdef MELO_DEV_PLUGIN_BOX
    if (!QFileInfo::exists(pluginBox)) pluginBox = QStringLiteral(MELO_DEV_PLUGIN_BOX);
#endif
    if (!QFileInfo(pluginBox).isExecutable()) pluginBox.clear();
    else pluginBox = QDir::toNativeSeparators(pluginBox);
#endif

    const bool dark = QGuiApplication::styleHints()->colorScheme() != Qt::ColorScheme::Light;

    QJsonObject params{
        {"dataDir", dataDir},
        {"musicDir", musicDir},
        {"ytdlpPath", ytdlp},
        {"ytdlpSeedPath", ytdlpSeed},
        {"ffmpegPath", ffmpeg},
        {"pluginBoxPath", pluginBox},
        {"osPrefersDark", dark},
        {"appVersion", QCoreApplication::applicationVersion()},
    };
    auto* c = rpc_->call("initialize", params, 15000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        std::fprintf(stderr, "[melo] sidecar ready: %s\n",
                     QJsonDocument(r.toObject()).toJson(QJsonDocument::Compact).constData());
        ready_ = true;
        emit readyChanged();
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("initialize", m);
    });
}

// The QML entry points refuse a call chain that started in plugin JS: a
// plugin can call melo's own QML functions, and those call these.
static bool refusedForPlugin(const QString& method) { return meloRefusePluginCall(method); }

// An rpc answer is built in the callback's engine: the sidecar is shared with
// other engines, and qjsEngine(this) names only the first to wrap it.
static void answer(QObject* self, const QJSValue& cb, const QVariantMap& reply) {
    if (!cb.isCallable()) return;
    QJSEngine* e = meloValueEngine(cb);
    if (!e) e = qjsEngine(self);
    if (e) cb.call({ e->toScriptValue(reply) });
}

void SidecarService::search(const QString& query, const QVariantMap& filters) {
    if (refusedForPlugin(QStringLiteral("yt/search"))) return;
    QJsonObject params{{"query", query}};
    if (!filters.isEmpty()) params["filters"] = QJsonObject::fromVariantMap(filters);
    auto* c = rpc_->call("yt/search", params);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        emit searchResults(o["results"].toArray(), o["playlists"].toArray(),
                           o["continuation"].toString(), false, o["channels"].toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("search", m);
    });
}

void SidecarService::searchMore(const QString& continuation) {
    if (refusedForPlugin(QStringLiteral("yt/searchContinuation"))) return;
    auto* c = rpc_->call("yt/searchContinuation", {{"token", continuation}});
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        emit searchResults(o["results"].toArray(), o["playlists"].toArray(),
                           o["continuation"].toString(), true, o["channels"].toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("search", m);
    });
}

void SidecarService::rpc(const QString& method, const QVariantMap& params,
                         const QJSValue& callback, int timeoutMs) {
    auto cb = std::make_shared<QJSValue>(callback);
    if (refusedForPlugin(method)) {
        // answered later, once the plugin's JS is off the stack
        QMetaObject::invokeMethod(this, [this, cb] {
            answer(this, *cb, {{"ok", false}, {"error", QStringLiteral("refused: called from plugin code")}});
        }, Qt::QueuedConnection);
        return;
    }
    auto* c = call(method, QJsonObject::fromVariantMap(params), timeoutMs);
    connect(c, &RpcCall::finished, this, [this, cb](const QJsonValue& r) {
        answer(this, *cb, {{"ok", true}, {"result", r.toVariant()}});
    });
    connect(c, &RpcCall::failed, this, [this, cb](int, const QString& m) {
        answer(this, *cb, {{"ok", false}, {"error", m}});
    });
}

void SidecarService::listPlugins() {
    if (refusedForPlugin(QStringLiteral("plugins/list"))) return;
    auto* c = call("plugins/list", {}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        emit pluginsChanged(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/list", m);
    });
}

void SidecarService::setPluginEnabled(const QString& id, bool on) {
    if (refusedForPlugin(QStringLiteral("plugins/setEnabled"))) return;
    auto* c = call("plugins/setEnabled", QJsonObject{{"id", id}, {"on", on}}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        emit pluginsChanged(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/setEnabled", m);
    });
}

void SidecarService::setPluginGrants(const QString& id, const QJsonObject& grants) {
    if (refusedForPlugin(QStringLiteral("plugins/setGrants"))) return;
    auto* c = call("plugins/setGrants",
                   QJsonObject{{"id", id}, {"grants", grants}}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        emit pluginsChanged(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/setGrants", m);
    });
}

void SidecarService::rescanPlugins() {
    if (refusedForPlugin(QStringLiteral("plugins/rescan"))) return;
    auto* c = call("plugins/rescan", QJsonObject{}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        emit pluginsChanged(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/rescan", m);
    });
}

void SidecarService::pluginSearch(const QString& sourceId, const QString& query,
                                  const QString& continuation) {
    if (refusedForPlugin(QStringLiteral("plugin/search"))) return;
    const bool append = !continuation.isEmpty();
    QJsonObject params{{"sourceId", sourceId}, {"query", query}};
    if (append) params["continuation"] = continuation;
    auto* c = call("plugin/search", params, 10000);
    connect(c, &RpcCall::finished, this, [this, sourceId, append, query](const QJsonValue& r) {
        const QJsonObject o = r.toObject();
        emit pluginSearchResults(sourceId, o.value("tracks").toArray(),
                                 o.value("continuation").toString(), append, query);
    });
    connect(c, &RpcCall::failed, this, [this, sourceId, query](int, const QString&) {
        emit pluginSearchFailed(sourceId, query);
    });
}

void SidecarService::sendPlayerEvent(const QString& type, const QVariantMap& payload) {
    if (!ready()) return;
    call("player/event",
         QJsonObject{{"type", type}, {"payload", QJsonObject::fromVariantMap(payload)}},
         5000);   // result ignored
}

int SidecarService::requestsInFlight() const { return rpc_ ? rpc_->inFlight() : 0; }

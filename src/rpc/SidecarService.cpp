#include "SidecarService.h"
#include "SidecarProcess.h"
#include "RpcClient.h"
#include "paths.h"
#include "../core/BrowserRegistry.h"
#include "../core/ProcessStarts.h"
#include "../core/jsvalue.h"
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
    connect(proc_, &SidecarProcess::exited, this, [this] {
        if (ytdlpState_ == QLatin1String("downloading")) setYtdlpStatus({}, 0, 0);
        setStreamStats({});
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
        if (method.startsWith(QLatin1String("secrets/"))) { emit secretsNotified(method, params); return; }
        emit notified(method, params);
        if (method == "library/changed") emit libraryChanged();
        else if (method == "library/delta") emit libraryDelta(params);
        else if (method == "library/shown") emit libraryShown(params);
        else if (method == "job/done")
            emit jobDone(params["jobId"].toString(), params["ok"].toBool(), params["result"].toObject());
        else if (method == "plugins/changed")
            setPlugins(params.value("plugins").toArray());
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
    const QString ytdlp = meloConfigDir() + "/bin/yt-dlp.exe";
    const QString ytdlpSeed = meloAppDir() + "/yt-dlp.exe";
#else
    const QString shared = QDir::homePath() + "/.local/share/" + meloAppName() + "/bin/yt-dlp";
    const QString release = QDir::homePath() + "/.local/share/melo/bin/yt-dlp";
    const bool own = !qEnvironmentVariableIsEmpty("MELO_CONFIG_DIR");
    const QString ytdlp = own ? meloConfigDir() + "/bin/yt-dlp" : shared;
    const QString seedFrom = own ? shared : release;
    const QString ytdlpSeed = seedFrom != ytdlp && QFileInfo::exists(seedFrom) ? seedFrom : QString();
#endif

#ifdef Q_OS_WIN
    QString ffmpeg = meloAppDir() + QStringLiteral("/ffmpeg.exe");
#else
    QString ffmpeg = meloAppDir() + QStringLiteral("/ffmpeg");
#endif
#ifdef MELO_DEV_FFMPEG
    if (!QFileInfo::exists(ffmpeg)) ffmpeg = QStringLiteral(MELO_DEV_FFMPEG);
#endif
    if (!QFileInfo(ffmpeg).isExecutable()) ffmpeg.clear();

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

#ifdef Q_OS_WIN
    QString readings = meloAppDir() + QStringLiteral("/melo-mecab.exe");
#else
    QString readings = meloAppDir() + QStringLiteral("/melo-mecab");
#endif
    QString readingsDic;
#ifdef MELO_DEV_READINGS
    if (!QFileInfo::exists(readings)) readings = QStringLiteral(MELO_DEV_READINGS);
    readingsDic = meloReadingsDic(readings, QStringLiteral(MELO_DEV_READINGS), QStringLiteral(MELO_DEV_READINGS_DIC));
#endif
    if (!QFileInfo(readings).isExecutable()) readings.clear();
    else readings = QDir::toNativeSeparators(readings);
    if (!readingsDic.isEmpty()) readingsDic = QDir::toNativeSeparators(readingsDic);

    QString smb;
#if defined(Q_OS_LINUX)
    smb = meloAppDir() + QStringLiteral("/melo-smb");
#ifdef MELO_DEV_SMB
    if (!QFileInfo::exists(smb)) smb = QStringLiteral(MELO_DEV_SMB);
#endif
    if (!QFileInfo(smb).isExecutable()) smb.clear();
#endif

    const bool dark = QGuiApplication::styleHints()->colorScheme() != Qt::ColorScheme::Light;

    QJsonObject params{
        {"dataDir", dataDir},
        {"musicDir", musicDir},
        {"ytdlpPath", ytdlp},
        {"ytdlpSeedPath", ytdlpSeed},
        {"ffmpegPath", ffmpeg},
        {"pluginBoxPath", pluginBox},
        {"readingsPath", readings},
        {"smbPath", smb},
        {"readingsDicPath", readingsDic},
        {"osPrefersDark", dark},
        {"appVersion", QCoreApplication::applicationVersion()},
        {"appName", meloAppName()},
    };
    auto* c = rpc_->call("initialize", withProcessStarts(params), 15000);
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

static bool refusedForPlugin(const QString& method) { return meloRefusePluginCall(method); }

static void answer(QObject* self, const QJSValue& cb, const QJsonObject& reply) {
    if (!cb.isCallable()) return;
    QJSEngine* e = meloValueEngine(cb);
    if (!e) e = qjsEngine(self);
    if (e) cb.call({ rpcAnswer(e, reply) });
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
        QMetaObject::invokeMethod(this, [this, cb] {
            answer(this, *cb, {{"ok", false}, {"error", QStringLiteral("refused: called from plugin code")}});
        }, Qt::QueuedConnection);
        return;
    }
    auto* c = call(method, rpcParams(withBrowserRegistry(method, params)), timeoutMs);
    connect(c, &RpcCall::finished, this, [this, cb, method](const QJsonValue& r) {
        const QJsonObject started = browserStartParams(method, r);
        if (!started.isEmpty()) call(QStringLiteral("signin/browserStart"), started, 5000);
        answer(this, *cb, {{"ok", true}, {"result", r}});
    });
    connect(c, &RpcCall::failed, this, [this, cb](int, const QString& m, const QJsonValue& data) {
        QJsonObject a{{"ok", false}, {"error", m}};
        if (data.isObject()) a["data"] = data;
        answer(this, *cb, a);
    });
}

void SidecarService::listPlugins() {
    if (refusedForPlugin(QStringLiteral("plugins/list"))) return;
    auto* c = call("plugins/list", {}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setPlugins(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/list", m);
    });
}

void SidecarService::setPluginEnabled(const QString& id, bool on) {
    if (refusedForPlugin(QStringLiteral("plugins/setEnabled"))) return;
    auto* c = call("plugins/setEnabled", QJsonObject{{"id", id}, {"on", on}}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setPlugins(r.toObject().value("plugins").toArray());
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
        setPlugins(r.toObject().value("plugins").toArray());
    });
    connect(c, &RpcCall::failed, this, [this](int, const QString& m) {
        emit rpcFailed("plugins/setGrants", m);
    });
}

void SidecarService::rescanPlugins() {
    if (refusedForPlugin(QStringLiteral("plugins/rescan"))) return;
    auto* c = call("plugins/rescan", QJsonObject{}, 10000);
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) {
        setPlugins(r.toObject().value("plugins").toArray());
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
    connect(c, &RpcCall::failed, this, [this, sourceId, query](int, const QString& m, const QJsonValue& data) {
        emit pluginSearchFailed(sourceId, query, m, data.toObject().toVariantMap());
    });
}

void SidecarService::sendPlayerEvent(const QString& type, const QVariantMap& payload) {
    if (!ready()) return;
    call("player/event",
         QJsonObject{{"type", type}, {"payload", QJsonObject::fromVariantMap(payload)}},
         5000);
}

int SidecarService::requestsInFlight() const { return rpc_ ? rpc_->inFlight() : 0; }

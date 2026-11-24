#pragma once
#include <QObject>
#include <QJsonObject>
#include <QJsonArray>
#include <QJSValue>
#include <functional>
#include <memory>

class SidecarProcess;
class RpcClient;

// Typed facade over the RPC client. Owns initialize/re-initialize on (re)start.
class SidecarService : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY readyChanged)
    // "downloading" while the first-run yt-dlp download runs, "failed" if it
    // did not complete, empty otherwise
    Q_PROPERTY(QString ytdlpState READ ytdlpState NOTIFY ytdlpStateChanged)
    // bytes of that download so far; total is 0 until the size is known
    Q_PROPERTY(qint64 ytdlpReceived READ ytdlpReceived NOTIFY ytdlpProgressChanged)
    Q_PROPERTY(qint64 ytdlpTotal READ ytdlpTotal NOTIFY ytdlpProgressChanged)
    // this run's in-process stream tally: "12 of 15 · walled 2", empty before the first track
    Q_PROPERTY(QString streamStats READ streamStats NOTIFY streamStatsChanged)
public:
    explicit SidecarService(QObject* parent = nullptr);

    void start();
    bool ready() const { return ready_; }
    QString ytdlpState() const { return ytdlpState_; }
    qint64 ytdlpReceived() const { return ytdlpReceived_; }
    qint64 ytdlpTotal() const { return ytdlpTotal_; }
    QString streamStats() const { return streamStats_; }

    // RPC timeout for a call that may need yt-dlp: normalMs, or long enough to
    // outlast the first-run download while one is running (300 s + SUMS fetch).
    int ytdlpTimeoutMs(int normalMs) const;

    // Generic typed access for stores/coordinator (returns self-deleting RpcCall).
    class RpcCall* call(const QString& method, const QJsonObject& params = {}, int timeoutMs = 30000);
    int requestsInFlight() const;   // a page still loading has some
    // the reply parsed and prepared off the GUI thread (RpcClient::callPrepared)
    class RpcCall* callPrepared(const QString& method, const QJsonObject& params,
                                std::function<std::shared_ptr<void>(const QJsonValue&)> prepare,
                                int timeoutMs = 30000);

    // QML-callable; results via signals
    Q_INVOKABLE void search(const QString& query, const QVariantMap& filters = QVariantMap());
    Q_INVOKABLE void searchMore(const QString& continuation);
    // generic QML RPC: cb({ok, result}) or cb({ok:false, error}).
    // timeoutMs: batch jobs (metadata/batchEnrich does a network lookup per
    // track) outlive the 45s default.
    Q_INVOKABLE void rpc(const QString& method, const QVariantMap& params,
                         const QJSValue& callback, int timeoutMs = 45000);

    // Plugin surface
    Q_INVOKABLE void listPlugins();                                        // async -> pluginsChanged
    Q_INVOKABLE void setPluginEnabled(const QString& id, bool on);         // async -> pluginsChanged
    Q_INVOKABLE void setPluginGrants(const QString& id, const QJsonObject& grants);
    Q_INVOKABLE void rescanPlugins();                                      // async -> pluginsChanged
    Q_INVOKABLE void pluginSearch(const QString& sourceId, const QString& query,
                                  const QString& continuation = QString());
    void sendPlayerEvent(const QString& type, const QVariantMap& payload); // fire-and-forget

signals:
    void readyChanged();
    void ytdlpStateChanged();
    void ytdlpProgressChanged();
    void streamStatsChanged();
    void searchResults(const QJsonArray& results, const QJsonArray& playlists,
                       const QString& continuation, bool append, const QJsonArray& channels);
    void rpcFailed(const QString& what, const QString& message);
    void nodeMissing();
    void libraryChanged();
    // library/delta: {rev, tracks: {upsert, remove}, playlists: {upsert, remove}}
    void libraryDelta(const QJsonObject& delta);
    // every notification the sidecar sends, for stores that follow their own
    void notified(const QString& method, const QJsonObject& params);
    void jobDone(const QString& jobId, bool ok, const QJsonObject& result);
    void pluginsChanged(const QJsonArray& plugins);
    void pluginSettingsChanged(const QString& id);     // one plugin's stored settings changed server-side
    // extraction failed in a way that a newer yt-dlp usually fixes; the UI
    // offers the nightly channel rather than switching silently
    void ytdlpStale(const QString& message);
    // the relay stopped serving url mid-stream, at byte `at`; the player sees it as an end
    void streamDropped(const QString& url, qint64 at);
    // the player reconnected to url and the stream flows again
    void streamResumed(const QString& url);
    // query: the search this answers, so a superseded search's late page is dropped
    void pluginSearchResults(const QString& sourceId, const QJsonArray& tracks,
                             const QString& continuation, bool append, const QString& query);
    void pluginSearchFailed(const QString& sourceId, const QString& query);

private:
    void initialize();

    SidecarProcess* proc_;
    RpcClient* rpc_;
    bool ready_ = false;
    void setYtdlpStatus(const QString& state, qint64 received, qint64 total);

    QString ytdlpState_;
    qint64 ytdlpReceived_ = 0;
    qint64 ytdlpTotal_ = 0;
    QString streamStats_;
    void setStreamStats(const QString& line);
};

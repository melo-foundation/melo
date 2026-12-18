#pragma once
#include <QObject>
#include <QJsonObject>
#include <QJsonArray>
#include <QJSValue>
#include <functional>
#include <memory>

class SidecarProcess;
class RpcClient;

class SidecarService : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY readyChanged)
    Q_PROPERTY(QString ytdlpState READ ytdlpState NOTIFY ytdlpStateChanged)
    Q_PROPERTY(qint64 ytdlpReceived READ ytdlpReceived NOTIFY ytdlpProgressChanged)
    Q_PROPERTY(qint64 ytdlpTotal READ ytdlpTotal NOTIFY ytdlpProgressChanged)
    Q_PROPERTY(QString streamStats READ streamStats NOTIFY streamStatsChanged)
    Q_PROPERTY(QJsonArray plugins READ plugins NOTIFY pluginsChanged)
public:
    explicit SidecarService(QObject* parent = nullptr);

    void start();
    bool ready() const { return ready_; }
    QString ytdlpState() const { return ytdlpState_; }
    qint64 ytdlpReceived() const { return ytdlpReceived_; }
    qint64 ytdlpTotal() const { return ytdlpTotal_; }
    QString streamStats() const { return streamStats_; }
    QJsonArray plugins() const { return plugins_; }
    void setPlugins(const QJsonArray& p) { plugins_ = p; emit pluginsChanged(p); }

    int ytdlpTimeoutMs(int normalMs) const;

    class RpcCall* call(const QString& method, const QJsonObject& params = {}, int timeoutMs = 30000);
    int requestsInFlight() const;
    class RpcCall* callPrepared(const QString& method, const QJsonObject& params,
                                std::function<std::shared_ptr<void>(const QJsonValue&)> prepare,
                                int timeoutMs = 30000);

    Q_INVOKABLE void search(const QString& query, const QVariantMap& filters = QVariantMap());
    Q_INVOKABLE void searchMore(const QString& continuation);
    Q_INVOKABLE void rpc(const QString& method, const QVariantMap& params,
                         const QJSValue& callback, int timeoutMs = 45000);

    Q_INVOKABLE void listPlugins();
    Q_INVOKABLE void setPluginEnabled(const QString& id, bool on);
    Q_INVOKABLE void setPluginGrants(const QString& id, const QJsonObject& grants);
    Q_INVOKABLE void rescanPlugins();
    Q_INVOKABLE void pluginSearch(const QString& sourceId, const QString& query,
                                  const QString& continuation = QString());
    void sendPlayerEvent(const QString& type, const QVariantMap& payload);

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
    void libraryDelta(const QJsonObject& delta);
    void libraryShown(const QJsonObject& params);
    void notified(const QString& method, const QJsonObject& params);
    void secretsNotified(const QString& method, const QJsonObject& params);
    void jobDone(const QString& jobId, bool ok, const QJsonObject& result);
    void pluginsChanged(const QJsonArray& plugins);
    void pluginSettingsChanged(const QString& id);
    void ytdlpStale(const QString& message);
    void streamDropped(const QString& url, qint64 at);
    void streamResumed(const QString& url);
    void pluginSearchResults(const QString& sourceId, const QJsonArray& tracks,
                             const QString& continuation, bool append, const QString& query);
    void pluginSearchFailed(const QString& sourceId, const QString& query,
                            const QString& message, const QVariantMap& data);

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
    QJsonArray plugins_;
    void setStreamStats(const QString& line);
};

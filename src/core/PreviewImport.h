#pragma once
#include <QHash>
#include <QObject>
#include <QString>

#include "ConfigImport.h"

class PluginSecrets;
class SidecarService;

class PreviewImport : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool available READ available CONSTANT)
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(double progress READ progress NOTIFY changed)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(int songs READ songs NOTIFY changed)
    Q_PROPERTY(int playlists READ playlists NOTIFY changed)
    Q_PROPERTY(int profiles READ profiles NOTIFY changed)

public:
    PreviewImport(const QString& from, const QString& to, bool enabled, SidecarService* sidecar, PluginSecrets* secrets,
                  ConfigImport::Keyrings keyrings = {}, QObject* parent = nullptr);
    ~PreviewImport() override;

    bool available() const { return available_; }
    QString state() const { return state_; }
    double progress() const { return progress_; }
    QString error() const { return error_; }
    int songs() const { return songs_; }
    int playlists() const { return playlists_; }
    int profiles() const { return profiles_; }

    Q_INVOKABLE void start();

signals:
    void changed();

private:
    void merged(const QJsonObject& result);
    void finish(const QString& error = {});

    QString from_;
    bool available_ = false;
    SidecarService* sidecar_;
    PluginSecrets* secrets_;
    ConfigImport::Keyrings keyrings_;
    std::unique_ptr<Keyring> fromKeys_;
    QString state_, error_;
    double progress_ = 0;
    int songs_ = 0, playlists_ = 0, profiles_ = 0;
};

#pragma once
#include <QObject>
#include <QString>
#include <QStringList>
#include <QThread>

#include "Keyring.h"

#include <atomic>
#include <functional>
#include <memory>

class ConfigImport : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool offered READ offered NOTIFY changed)
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(double progress READ progress NOTIFY changed)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(QString from READ from CONSTANT)

public:
    using Keyrings = std::function<std::unique_ptr<Keyring>(const QString& scope)>;
    ConfigImport(const QString& from, const QString& to, bool enabled, Keyrings keyrings = {},
                 QObject* parent = nullptr);
    ~ConfigImport() override;

    static constexpr const char* kStaging = "import-staging";
    static constexpr const char* kDoneMark = ".complete";
    static constexpr const char* kRecord = "import.json";

    static QStringList entries();
    static bool hasData(const QString& from);
    static bool sourceRunning(const QString& from);
    static QString copyInto(const QString& from, const QString& staging,
                            const std::function<void(qint64, qint64)>& progress,
                            const std::atomic_bool* stop = nullptr);
    static bool resumeOnboarding(const QString& settingsFile);
    static void copySecrets(Keyring& from, Keyring& to, std::function<void(int copied, bool read)> done);
    static bool applyStaged(const QString& to, QString* log = nullptr);
    static bool relaunch();

    bool offered() const { return offered_; }
    QString state() const { return state_; }
    double progress() const { return progress_; }
    QString error() const { return error_; }
    QString from() const;
    bool relaunchPending() const { return relaunch_; }

    Q_INVOKABLE void start();
    Q_INVOKABLE void decline();

signals:
    void changed();
    void restartWanted();

private:
    void record(const QString& result);
    void finished(const QString& error);
    void done();

    QString from_, to_;
    bool offered_ = false;
    bool relaunch_ = false;
    QString state_, error_;
    double progress_ = 0;
    std::atomic_bool stop_{false};
    QThread* worker_ = nullptr;
    Keyrings keyrings_;
    std::unique_ptr<Keyring> fromKeys_, toKeys_;
};

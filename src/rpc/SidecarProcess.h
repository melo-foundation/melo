#pragma once
#include <QObject>
#include <QProcess>
#include <QElapsedTimer>
#include <QProcessEnvironment>
#include <functional>
#include "NdjsonFramer.h"

class SidecarProcess : public QObject {
    Q_OBJECT
public:
    static inline std::function<void(QProcessEnvironment&)> envHook;
    explicit SidecarProcess(QObject* parent = nullptr);
    ~SidecarProcess() override;

    void start();
    void stop();
    bool running() const;
    void sendLine(const QByteArray& jsonLine);

signals:
    void lineReceived(const QByteArray& line);
    void started();
    void permanentlyFailed(const QString& reason);
    void nodeMissing();
    void exited();

private:
    static bool nodeVersionSupported(const QString& version);
    static QString nodeVersion(const QString& node);

private:
    void onReadyRead();
    void onFinished(int code, QProcess::ExitStatus status);
    static QString resolveNode();
    static QString resolveBundle();

    QProcess proc_;
    NdjsonFramer framer_;
    int restarts_ = 0;
    QElapsedTimer restartWindow_;
};

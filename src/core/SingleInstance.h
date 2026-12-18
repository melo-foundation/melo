#pragma once
#include <QByteArray>
#include <QCryptographicHash>
#include <QDir>
#include <QGuiApplication>
#include <QLocalServer>
#include <QLocalSocket>
#include <QStringList>
#include <QWindow>
#include <cstdio>
#include <functional>
#include <memory>
#ifdef Q_OS_WIN
#include <windows.h>
#endif

inline QString meloInstanceName(const QString& configDir) {
    const QByteArray key = QDir::cleanPath(configDir).toUtf8();
    return QStringLiteral("melo-")
         + QString::fromLatin1(QCryptographicHash::hash(key, QCryptographicHash::Sha1).toHex().left(16));
}

inline bool meloRaiseRunning(const QString& name, qint64 pid, const QStringList& opens = {}) {
#ifdef Q_OS_WIN
    if (pid > 0) AllowSetForegroundWindow(DWORD(pid));
#else
    Q_UNUSED(pid);
#endif
    QLocalSocket s;
    s.connectToServer(name);
    if (!s.waitForConnected(2000)) return false;
    QByteArray msg;
    for (const QString& u : opens) msg += "open " + u.toUtf8() + '\n';
    QByteArray line = "raise";
    const QByteArray token = qgetenv("XDG_ACTIVATION_TOKEN");
    if (!token.isEmpty()) line += ' ' + token;
    s.write(msg + line + '\n');
    s.waitForBytesWritten(2000);
    s.disconnectFromServer();
    if (s.state() != QLocalSocket::UnconnectedState) s.waitForDisconnected(500);
    return true;
}

inline void meloRaiseWindow(QWindow* main, const QByteArray& token = {}) {
    if (!main) return;
    QWindow* w = main;
    if (main->property("miniPlayer").toBool())
        for (QWindow* t : QGuiApplication::topLevelWindows())
            if (t->title() == QLatin1String("melo-mini") && t->isVisible()) { w = t; break; }
    if (!token.isEmpty()) qputenv("XDG_ACTIVATION_TOKEN", token);
    if (w->windowStates() & Qt::WindowMinimized)
        w->setWindowStates(w->windowStates() & ~Qt::WindowMinimized);
    w->show();
    w->raise();
    w->requestActivate();
}

class MeloInstanceServer {
public:
    bool listen(const QString& name) {
        server_.setSocketOptions(QLocalServer::UserAccessOption);
        QLocalServer::removeServer(name);
        if (!server_.listen(name)) {
            std::fprintf(stderr, "[melo] instance socket %s: %s\n", qPrintable(name),
                         qPrintable(server_.errorString()));
            return false;
        }
        QObject::connect(&server_, &QLocalServer::newConnection, &server_, [this] {
            while (QLocalSocket* s = server_.nextPendingConnection()) {
                auto done = std::make_shared<bool>(false);
                auto read = [this, s, done] {
                    while (!*done && s->canReadLine()) {
                        const QByteArray line = s->readLine().trimmed();
                        if (line.startsWith("open ")) { if (onOpen) onOpen(QString::fromUtf8(line.mid(5))); continue; }
                        *done = true;
                        handle(line);
                    }
                };
                auto finish = [this, s, done, read] {
                    read();
                    if (!*done) { *done = true; handle("raise"); }
                    s->deleteLater();
                };
                QObject::connect(s, &QLocalSocket::readyRead, s, read);
                QObject::connect(s, &QLocalSocket::disconnected, s, finish);
                read();
                if (s->state() == QLocalSocket::UnconnectedState) finish();
            }
        });
        return true;
    }
    std::function<void(const QByteArray& token)> onRaise;
    std::function<void(const QString& url)> onOpen;

private:
    void handle(const QByteArray& line) {
        if (line != "raise" && !line.startsWith("raise ")) return;
        std::fprintf(stderr, "[melo] another launch: %s\n", onRaise ? "window forward" : "still starting");
        if (onRaise) onRaise(line.mid(6));
    }
    QLocalServer server_;
};

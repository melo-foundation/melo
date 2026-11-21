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

// One melo per config directory (the lock in main.cpp). A second launch asks
// the running one over a local socket to bring its window forward, then exits.
// The message is lines: "open <url>" per file it was given, then "raise" plus
// the launch's Wayland activation token.

inline QString meloInstanceName(const QString& configDir) {
    const QByteArray key = QDir::cleanPath(configDir).toUtf8();
    return QStringLiteral("melo-")
         + QString::fromLatin1(QCryptographicHash::hash(key, QCryptographicHash::Sha1).toHex().left(16));
}

// false: no running melo answered on `name`
inline bool meloRaiseRunning(const QString& name, qint64 pid, const QStringList& opens = {}) {
#ifdef Q_OS_WIN
    // a fresh launch holds the foreground right: it passes to the running melo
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
    // a melo still starting reads nothing yet: the connection alone asks
    s.waitForBytesWritten(2000);
    s.disconnectFromServer();
    if (s.state() != QLocalSocket::UnconnectedState) s.waitForDisconnected(500);
    return true;
}

// The window on screen comes forward: the mini player in mini mode, else main.
inline void meloRaiseWindow(QWindow* main, const QByteArray& token = {}) {
    if (!main) return;
    QWindow* w = main;
    if (main->property("miniPlayer").toBool())
        for (QWindow* t : QGuiApplication::topLevelWindows())
            if (t->title() == QLatin1String("melo-mini") && t->isVisible()) { w = t; break; }
    // Qt's Wayland requestActivate spends this token
    if (!token.isEmpty()) qputenv("XDG_ACTIVATION_TOKEN", token);
    if (w->windowStates() & Qt::WindowMinimized)
        w->setWindowStates(w->windowStates() & ~Qt::WindowMinimized);
    w->show();
    w->raise();
    w->requestActivate();
}

class MeloInstanceServer {
public:
    // Before any slow startup step: a launch meanwhile connects, and its
    // request waits in the socket until the event loop runs.
    bool listen(const QString& name) {
        server_.setSocketOptions(QLocalServer::UserAccessOption);
        QLocalServer::removeServer(name);   // a crashed melo's socket file; the lock says none runs
        if (!server_.listen(name)) {
            std::fprintf(stderr, "[melo] instance socket %s: %s\n", qPrintable(name),
                         qPrintable(server_.errorString()));
            return false;
        }
        QObject::connect(&server_, &QLocalServer::newConnection, &server_, [this] {
            while (QLocalSocket* s = server_.nextPendingConnection()) {
                // a connection is one request, its line or not: a Windows pipe
                // drops the line when the launch exits before melo reads it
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
    // set once the window exists; a request before then is dropped
    std::function<void(const QByteArray& token)> onRaise;
    // a file or URL the launch was given; set with onRaise
    std::function<void(const QString& url)> onOpen;

private:
    void handle(const QByteArray& line) {
        if (line != "raise" && !line.startsWith("raise ")) return;
        std::fprintf(stderr, "[melo] another launch: %s\n", onRaise ? "window forward" : "still starting");
        if (onRaise) onRaise(line.mid(6));
    }
    QLocalServer server_;
};

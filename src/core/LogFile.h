#pragma once
#include <QByteArray>
#include <QString>
#include <QtGlobal>
#include <cstdio>

class LogFile {
public:
    explicit LogFile(const QString& dir, qint64 cap = 5 * 1024 * 1024, int keep = 3);
    ~LogFile();
    void writeLine(const QByteArray& line);
    void flush();
    QString path() const { return path_; }

    static QByteArray redact(const QByteArray& line);

    static bool startTee(const QString& dir, bool smoke);
    static void stopTee();
    static bool teeRunning();

private:
    void open();
    void rotate();
    QString dir_, path_;
    qint64 cap_;
    int keep_;
    std::FILE* f_ = nullptr;
    qint64 size_ = 0;
};

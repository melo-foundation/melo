#pragma once
#include <QByteArray>
#include <QFile>
#include <QString>
#include <QTemporaryDir>
#include <cstdio>
#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#endif

class LogCapture {
public:
    LogCapture() : path_(dir_.filePath("log.txt")) {
        std::fflush(stderr);
        saved_ = ::dup(2);
        FILE* f = std::fopen(path_.toLocal8Bit().constData(), "w");
        ::dup2(::fileno(f), 2);
        std::fclose(f);
    }
    ~LogCapture() {
        const QByteArray all = text();
        ::dup2(saved_, 2);
        ::close(saved_);
        std::fwrite(all.constData(), 1, size_t(all.size()), stderr);
    }
    QByteArray text() const {
        std::fflush(stderr);
        QFile f(path_);
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
    }

private:
    QTemporaryDir dir_;
    QString path_;
    int saved_ = -1;
};

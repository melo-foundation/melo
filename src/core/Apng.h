#pragma once
#include <QByteArray>
#include <QImage>
#include <QList>

namespace Apng {
struct Animation {
    QList<QImage> frames;
    QList<int> delays;
    int loops = 0;
};
struct Caps {
    int maxFrames = 1000;
    int maxSide = 4096;
    qint64 maxBytes = 256ll << 20;
};
bool isApng(const QByteArray& data);
Animation decode(const QByteArray& data, const Caps& caps = {});
}

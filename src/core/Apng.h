#pragma once
#include <QByteArray>
#include <QImage>
#include <QList>

// Animated PNG, which Qt reads as its first frame only. Each frame is rebuilt
// as a PNG of its own (the file's header at the frame's size, its colour
// chunks, the frame's data) for QImage to decode, then laid on the canvas by
// its dispose and blend ops. Anything malformed, or over the caps, gives no
// frames: the caller shows the file as a still picture.
namespace Apng {
struct Animation {
    QList<QImage> frames;   // whole canvases, ARGB32 premultiplied
    QList<int> delays;      // ms per frame, as the file says
    int loops = 0;          // 0 forever
};
struct Caps {
    int maxFrames = 1000;
    int maxSide = 4096;
    qint64 maxBytes = 256ll << 20;   // all canvases together
};
bool isApng(const QByteArray& data);
Animation decode(const QByteArray& data, const Caps& caps = {});
}

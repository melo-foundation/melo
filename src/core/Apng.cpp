#include "Apng.h"
#include <QPainter>
#include <QtEndian>
#include <array>

namespace Apng {
namespace {
const char kSig[8] = {char(0x89), 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};

quint32 crc32(const char* data, qsizetype n, quint32 crc = 0xffffffffu) {
    static const std::array<quint32, 256> table = [] {
        std::array<quint32, 256> t{};
        for (quint32 i = 0; i < 256; ++i) {
            quint32 c = i;
            for (int k = 0; k < 8; ++k) c = (c & 1) ? 0xedb88320u ^ (c >> 1) : c >> 1;
            t[i] = c;
        }
        return t;
    }();
    for (qsizetype i = 0; i < n; ++i) crc = table[(crc ^ quint8(data[i])) & 0xff] ^ (crc >> 8);
    return crc;
}
quint32 be32(const char* p) { return qFromBigEndian<quint32>(reinterpret_cast<const uchar*>(p)); }
quint16 be16(const char* p) { return qFromBigEndian<quint16>(reinterpret_cast<const uchar*>(p)); }
void put32(QByteArray& out, quint32 v) {
    char b[4]; qToBigEndian(v, reinterpret_cast<uchar*>(b)); out.append(b, 4);
}
void chunk(QByteArray& out, const char type[4], const QByteArray& body) {
    put32(out, quint32(body.size()));
    QByteArray tb(type, 4);
    tb += body;
    out += tb;
    put32(out, crc32(tb.constData(), tb.size()) ^ 0xffffffffu);
}
struct Chunk { QByteArray type; QByteArray body; };
struct Frame {
    quint32 w = 0, h = 0, x = 0, y = 0;
    int delay = 100;
    quint8 dispose = 0, blend = 0;
    QByteArray data;   // the zlib stream, IDAT or fdAT bodies joined
};
}

// a chunk list, or empty if the bytes are not a well-formed PNG
static QList<Chunk> chunksOf(const QByteArray& d) {
    QList<Chunk> out;
    if (d.size() < 8 || memcmp(d.constData(), kSig, 8) != 0) return {};
    qsizetype at = 8;
    while (at + 12 <= d.size()) {
        const quint32 len = be32(d.constData() + at);
        if (len > quint32(d.size()) || at + 12 + qsizetype(len) > d.size()) return {};
        const QByteArray type = d.mid(at + 4, 4);
        const quint32 want = be32(d.constData() + at + 8 + len);
        if ((crc32(d.constData() + at + 4, 4 + len) ^ 0xffffffffu) != want) return {};
        out.append({type, d.mid(at + 8, len)});
        at += 12 + len;
        if (type == "IEND") return out;
    }
    return {};
}

bool isApng(const QByteArray& d) {
    // acTL comes before the first IDAT
    if (d.size() < 8 || memcmp(d.constData(), kSig, 8) != 0) return false;
    qsizetype at = 8;
    while (at + 8 <= d.size()) {
        const quint32 len = be32(d.constData() + at);
        const QByteArray type = d.mid(at + 4, 4);
        if (type == "acTL") return true;
        if (type == "IDAT" || type == "IEND") return false;
        at += 12 + qsizetype(len);
    }
    return false;
}

Animation decode(const QByteArray& data, const Caps& caps) {
    const QList<Chunk> cs = chunksOf(data);
    if (cs.isEmpty() || cs.first().type != "IHDR" || cs.first().body.size() != 13) return {};
    const QByteArray ihdr = cs.first().body;
    const quint32 cw = be32(ihdr.constData()), ch = be32(ihdr.constData() + 4);
    if (cw == 0 || ch == 0 || cw > quint32(caps.maxSide) || ch > quint32(caps.maxSide)) return {};
    int frameCount = -1, plays = 0;
    QList<QByteArray> colour;   // what a frame's PNG carries besides IHDR and data
    QList<Frame> frames;
    bool sawIdat = false, idatIsFrame = false;
    for (int i = 1; i < cs.size(); ++i) {
        const Chunk& c = cs[i];
        if (c.type == "acTL") {
            if (c.body.size() != 8) return {};
            frameCount = int(be32(c.body.constData()));
            plays = int(be32(c.body.constData() + 4));
        } else if (c.type == "fcTL") {
            if (c.body.size() != 26) return {};
            Frame f;
            f.w = be32(c.body.constData() + 4); f.h = be32(c.body.constData() + 8);
            f.x = be32(c.body.constData() + 12); f.y = be32(c.body.constData() + 16);
            const quint16 num = be16(c.body.constData() + 20), den = be16(c.body.constData() + 22);
            f.delay = int(qint64(num) * 1000 / (den == 0 ? 100 : den));
            f.dispose = quint8(c.body[24]); f.blend = quint8(c.body[25]);
            if (f.w == 0 || f.h == 0 || qint64(f.x) + f.w > cw || qint64(f.y) + f.h > ch || f.dispose > 2 || f.blend > 1) return {};
            if (!sawIdat) idatIsFrame = true;
            frames.append(f);
            if (frames.size() > caps.maxFrames) return {};
        } else if (c.type == "IDAT") {
            sawIdat = true;
            if (idatIsFrame && !frames.isEmpty()) frames.last().data += c.body;
        } else if (c.type == "fdAT") {
            if (c.body.size() < 4 || frames.isEmpty()) return {};
            frames.last().data += c.body.mid(4);
        } else if (c.type != "IEND" && !sawIdat) {
            // PLTE, tRNS, gAMA, cHRM, sRGB, iCCP, sBIT…: the colour every frame shares
            QByteArray raw;
            chunk(raw, c.type.constData(), c.body);
            colour.append(raw);
        }
    }
    if (frameCount <= 0 || frames.size() != frameCount || frames.size() < 2) return {};
    const qint64 bytes = qint64(cw) * ch * 4 * frames.size();
    if (bytes > caps.maxBytes) return {};

    Animation a;
    a.loops = plays;
    QImage canvas(int(cw), int(ch), QImage::Format_ARGB32_Premultiplied);
    canvas.fill(Qt::transparent);
    for (int i = 0; i < frames.size(); ++i) {
        const Frame& f = frames[i];
        if (f.data.isEmpty()) return {};
        QByteArray png(kSig, 8);
        QByteArray hdr = ihdr;
        qToBigEndian(f.w, reinterpret_cast<uchar*>(hdr.data()));
        qToBigEndian(f.h, reinterpret_cast<uchar*>(hdr.data() + 4));
        chunk(png, "IHDR", hdr);
        for (const QByteArray& c : colour) png += c;
        chunk(png, "IDAT", f.data);
        chunk(png, "IEND", {});
        QImage part;
        if (!part.loadFromData(png, "PNG") || part.width() != int(f.w) || part.height() != int(f.h)) return {};
        part = part.convertToFormat(QImage::Format_ARGB32_Premultiplied);
        const QRect r(int(f.x), int(f.y), int(f.w), int(f.h));
        // dispose "previous" on the first frame is "background"
        const quint8 dispose = (i == 0 && f.dispose == 2) ? 1 : f.dispose;
        const QImage before = dispose == 2 ? canvas.copy(r) : QImage();
        {
            QPainter p(&canvas);
            p.setCompositionMode(f.blend == 0 ? QPainter::CompositionMode_Source : QPainter::CompositionMode_SourceOver);
            p.drawImage(r.topLeft(), part);
        }
        a.frames.append(canvas.copy());
        a.delays.append(f.delay);
        QPainter p(&canvas);
        p.setCompositionMode(QPainter::CompositionMode_Source);
        if (dispose == 1) p.fillRect(r, Qt::transparent);
        else if (dispose == 2) p.drawImage(r.topLeft(), before);
    }
    return a;
}
}

#pragma once
#include <QByteArray>
#include <QString>
#include <array>
#include <atomic>
#include <optional>
#include <vector>

class QFileDevice;

namespace zsync {

struct Rsum { quint16 a = 0, b = 0; };
Rsum rsumBlock(const uchar* data, qsizetype len);
inline void rsumRoll(Rsum& r, uchar out, uchar in, int shift) {
    r.a = quint16(r.a + in - out);
    r.b = quint16(r.b + r.a - quint16(quint32(out) << shift));
}

struct BlockSum {
    quint16 a = 0, b = 0;
    std::array<uchar, 16> md4 {};
};

struct Control {
    QString filename;
    QString url;
    QByteArray sha1;
    QString mtime;
    qint64 length = 0;
    int blocksize = 0;
    int blockShift = 0;
    int seqMatches = 1, rsumBytes = 4, checksumBytes = 16;
    quint16 aMask = 0xffff;
    std::vector<BlockSum> blocks;

    qint64 blockCount() const { return qint64(blocks.size()); }
    qint64 blockStart(qint64 id) const { return id << blockShift; }
    qint64 blockLen(qint64 id) const { return qMin<qint64>(blocksize, length - blockStart(id)); }
    bool weakMatches(qint64 id, Rsum r) const {
        const BlockSum& s = blocks[size_t(id)];
        return s.a == (r.a & aMask) && s.b == r.b;
    }
    bool strongMatches(qint64 id, const uchar* block) const;
};

constexpr int kMaxBlocksize = 1 << 20;
constexpr qint64 kMaxLength = qint64(4) << 30;
constexpr qint64 kMaxBlocks = qint64(1) << 23;
constexpr qint64 kMaxControlBytes = qint64(16) << 20;

std::optional<Control> parse(const QByteArray& bytes, QString* error = nullptr);

bool scan(const Control& c, const QString& sourcePath, QFileDevice& out,
          std::vector<char>& have, const std::atomic<bool>* cancel = nullptr,
          QString* error = nullptr);

std::vector<std::pair<qint64, qint64>> missingRanges(const std::vector<char>& have, qint64 mergeGap = 0);

}

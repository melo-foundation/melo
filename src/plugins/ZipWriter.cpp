#include "ZipWriter.h"

#include <zlib.h>

namespace {

void put16(QByteArray& b, quint16 v) {
    b.append(char(v & 0xff)); b.append(char(v >> 8));
}
void put32(QByteArray& b, quint32 v) {
    put16(b, quint16(v & 0xffff)); put16(b, quint16(v >> 16));
}

QByteArray deflateRaw(const QByteArray& in) {
    z_stream s = {};
    if (deflateInit2(&s, Z_BEST_COMPRESSION, Z_DEFLATED, -MAX_WBITS, 8, Z_DEFAULT_STRATEGY) != Z_OK)
        return {};
    QByteArray out(int(deflateBound(&s, uLong(in.size()))), Qt::Uninitialized);
    s.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(in.constData()));
    s.avail_in = uInt(in.size());
    s.next_out = reinterpret_cast<Bytef*>(out.data());
    s.avail_out = uInt(out.size());
    const int ret = ::deflate(&s, Z_FINISH);
    const qint64 n = qint64(s.total_out);
    deflateEnd(&s);
    if (ret != Z_STREAM_END) return {};
    out.truncate(int(n));
    return out;
}

// 1980-01-01 00:00: the archive's bytes depend on its content only
constexpr quint16 kDosTime = 0;
constexpr quint16 kDosDate = (0 << 9) | (1 << 5) | 1;

}   // namespace

void ZipWriter::add(const QString& name, const QByteArray& data) {
    Entry e;
    e.name = name.toUtf8();
    e.size = data.size();
    e.crc = quint32(::crc32(::crc32(0L, Z_NULL, 0), reinterpret_cast<const Bytef*>(data.constData()),
                            uInt(data.size())));
    const QByteArray packed = deflateRaw(data);
    if (!packed.isEmpty() && packed.size() < data.size()) { e.method = 8; e.payload = packed; }
    else { e.method = 0; e.payload = data; }
    entries_.append(e);
}

QByteArray ZipWriter::finish() const {
    QByteArray out, dir;
    for (const Entry& e : entries_) {
        const quint32 offset = quint32(out.size());
        put32(out, 0x04034b50);
        put16(out, 20); put16(out, 0x0800); put16(out, e.method);
        put16(out, kDosTime); put16(out, kDosDate);
        put32(out, e.crc); put32(out, quint32(e.payload.size())); put32(out, quint32(e.size));
        put16(out, quint16(e.name.size())); put16(out, 0);
        out.append(e.name); out.append(e.payload);

        put32(dir, 0x02014b50);
        put16(dir, (3 << 8) | 20); put16(dir, 20); put16(dir, 0x0800); put16(dir, e.method);
        put16(dir, kDosTime); put16(dir, kDosDate);
        put32(dir, e.crc); put32(dir, quint32(e.payload.size())); put32(dir, quint32(e.size));
        put16(dir, quint16(e.name.size())); put16(dir, 0); put16(dir, 0);
        put16(dir, 0); put16(dir, 0);
        put32(dir, quint32(0100644) << 16);   // a regular file, rw-r--r--
        put32(dir, offset);
        dir.append(e.name);
    }
    const quint32 dirOffset = quint32(out.size());
    out.append(dir);
    put32(out, 0x06054b50);
    put16(out, 0); put16(out, 0);
    put16(out, quint16(entries_.size())); put16(out, quint16(entries_.size()));
    put32(out, quint32(dir.size())); put32(out, dirOffset);
    put16(out, 0);
    return out;
}

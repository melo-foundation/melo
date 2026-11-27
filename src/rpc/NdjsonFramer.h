#pragma once
#include <QByteArray>

// The sidecar's stdout as NDJSON: chunks in, one call per complete line out,
// blank lines dropped, a partial line kept for the next chunk.
class NdjsonFramer {
public:
    template <typename Emit>
    void feed(const QByteArray& chunk, Emit&& emitLine) {
        buf_ += chunk;
        qsizetype nl;
        while ((nl = buf_.indexOf('\n')) >= 0) {
            const QByteArray line = buf_.left(nl);
            buf_.remove(0, nl + 1);
            if (!line.trimmed().isEmpty()) emitLine(line);
        }
    }
    void clear() { buf_.clear(); }
    qsizetype pending() const { return buf_.size(); }

private:
    QByteArray buf_;
};

#pragma once

#include <QByteArray>
#include <QList>
#include <QString>

// A ZIP archive built in memory: deflate (8), or stored (0) where deflate does
// not shrink the entry. No zip64, so the whole archive stays under 4 GiB.
class ZipWriter {
public:
    void add(const QString& name, const QByteArray& data);
    QByteArray finish() const;

private:
    struct Entry {
        QByteArray name;
        quint16 method = 0;
        quint32 crc = 0;
        QByteArray payload;
        qint64 size = 0;
    };
    QList<Entry> entries_;
};

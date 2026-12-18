#pragma once

#include <QByteArray>
#include <QList>
#include <QString>

class ZipWriter {
public:
    void add(const QString& name, const QByteArray& data, quint32 mode = 0100644);
    QByteArray finish() const;

private:
    struct Entry {
        QByteArray name;
        quint16 method = 0;
        quint32 crc = 0;
        QByteArray payload;
        qint64 size = 0;
        quint32 mode = 0100644;
    };
    QList<Entry> entries_;
};

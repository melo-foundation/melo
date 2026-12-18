#pragma once

#include <QByteArray>
#include <QHash>
#include <QList>
#include <QString>
#include <QStringList>

class ZipReader {
public:
    static constexpr qint64 kMaxArchiveBytes = 64LL << 20;
    static constexpr qint64 kMaxEntryBytes = 64LL << 20;

    explicit ZipReader(QByteArray bytes);

    bool isValid() const { return valid_; }

    QString errorString() const { return error_; }

    QStringList entryNames() const;

    QByteArray read(const QString& name) const;

    bool isLink(const QString& name) const;
    quint32 unixMode(const QString& name) const;
    qint64 declaredSize(const QString& name) const;

private:
    struct Entry {
        QString name;
        quint16 method = 0;
        quint32 crc = 0;
        qint64 compressedSize = 0;
        qint64 uncompressedSize = 0;
        qint64 dataOffset = 0;
        bool link = false;
        quint32 mode = 0;
    };

    void finish(bool ok);
    bool parseBuffer();
    QByteArray inflateRaw(const Entry& e) const;

    QByteArray buf_;
    QList<Entry> entries_;
    QHash<QString, int> index_;
    QString error_;
    bool valid_ = false;
};

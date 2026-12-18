#include "SkinArchive.h"
#include <QImageReader>
#include <QBuffer>

#include "ZipReader.h"

#include <QByteArray>
#include <QSet>
#include <QStringDecoder>

#include <utility>

namespace {

bool isImageName(const QString& name) {
    static const QSet<QString> kImageSuffixes = {
        QStringLiteral("bmp"), QStringLiteral("png"), QStringLiteral("gif"),
        QStringLiteral("jpg"), QStringLiteral("jpeg"), QStringLiteral("cur"),
        QStringLiteral("ico"),
    };
    const qsizetype dot = name.lastIndexOf(QLatin1Char('.'));
    if (dot < 0) return false;
    return kImageSuffixes.contains(name.mid(dot + 1).toLower());
}

QStringList foldedNames(const QStringList& names) {
    QStringList out;
    out.reserve(names.size());
    for (const QString& n : names) out.append(n.toLower());
    return out;
}

QString commonDirectory(const QStringList& folded) {
    if (folded.isEmpty()) return {};
    QString prefix = folded.constFirst();
    for (const QString& n : folded) {
        qsizetype i = 0;
        const qsizetype max = qMin(prefix.size(), n.size());
        while (i < max && prefix.at(i) == n.at(i)) ++i;
        prefix.truncate(i);
        if (prefix.isEmpty()) return {};
    }
    prefix.truncate(prefix.lastIndexOf(QLatin1Char('/')) + 1);
    return prefix;
}

QString skinDirectory(const QStringList& folded) {
    QString candidate;
    int found = 0;
    for (const QString& n : folded) {
        if (!n.endsWith(QLatin1String("/main.bmp"))) continue;
        if (++found > 1) return {};
        candidate = n.left(n.size() - 8);
    }
    if (candidate.isEmpty()) return {};
    QSet<QString> keys;
    for (const QString& n : folded) {
        const QString key = n.startsWith(candidate) ? n.mid(candidate.size()) : n;
        if (key.isEmpty()) continue;
        if (keys.contains(key)) return {};
        keys.insert(key);
    }
    return candidate;
}

QString decodeText(const QByteArray& bytes) {
    QStringDecoder utf8(QStringDecoder::Utf8, QStringDecoder::Flag::Stateless);
    QString out = utf8(bytes);
    if (utf8.hasError()) return QString::fromLatin1(bytes);
    return out;
}

}

std::shared_ptr<const SkinArchive> SkinArchive::load(QByteArray bytes,
                                                     const QString& label,
                                                     QString* error) {
    if (error) error->clear();

    const ZipReader zip(std::move(bytes));
    if (!zip.isValid()) {
        if (error) *error = QStringLiteral("%1: %2").arg(label, zip.errorString());
        return {};
    }

    std::shared_ptr<SkinArchive> a(new SkinArchive);
    a->names_ = zip.entryNames();
    {
        const QStringList folded = foldedNames(a->names_);
        a->prefix_ = commonDirectory(folded);
        if (a->prefix_.isEmpty()) a->prefix_ = skinDirectory(folded);
    }
    a->images_.reserve(a->names_.size());

    qint64 decoded = 0;
    for (const QString& name : std::as_const(a->names_)) {
        if (decoded >= kMaxDecodedBytes) break;

        const QString key = a->fold(name);
        if (key.isEmpty()) continue;
        if (a->images_.contains(key) || a->texts_.contains(key)) continue;

        const QByteArray bytes = zip.read(name);
        if (bytes.isEmpty()) continue;

        if (isImageName(name)) {
            QBuffer buf;
            buf.setData(bytes);
            buf.open(QIODevice::ReadOnly);
            const qsizetype dot = name.lastIndexOf(QLatin1Char('.'));
            QImageReader reader(&buf, name.mid(dot + 1).toLower().toLatin1());
            reader.setAutoDetectImageFormat(false);
            reader.setAutoTransform(false);

            const QSize dim = reader.size();
            if (dim.isValid()
                && (qint64(dim.width()) * qint64(dim.height()) > kMaxImagePixels
                    || qint64(dim.width()) * qint64(dim.height()) * 4 > (64LL << 20))) continue;

            QImage img = reader.read();
            if (!img.isNull()) {
                decoded += img.sizeInBytes();
                a->images_.insert(key, img);
            } else {
                decoded += qint64(bytes.size());
            }
        } else {
            const QString t = decodeText(bytes);
            decoded += qint64(t.size()) * qint64(sizeof(QChar));
            a->texts_.insert(key, t);
        }
    }

    return a;
}

#include "SkinImageProvider.h"

#include "SkinArchive.h"

#include <QImage>
#include <QSize>
#include <QStringList>
#include <QUrl>

SkinImageProvider::SkinImageProvider(Resolver resolver)
    : QQuickImageProvider(QQuickImageProvider::Image),
      resolve_(std::move(resolver)) {}

QImage SkinImageProvider::requestImage(const QString& id, QSize* size,
                                       const QSize& requestedSize) {
    if (size) *size = QSize();

    const QStringList parts = id.split(QLatin1Char('/'));
    if (parts.size() != 3) return {};
    if (parts.at(0).isEmpty() || parts.at(1).isEmpty()
        || parts.at(2).isEmpty())
        return {};
    if (!resolve_) return {};

    QString entry = parts.at(2);
    const qsizetype hash = entry.indexOf(QLatin1Char('#'));
    if (hash >= 0) entry.truncate(hash);
    entry = QUrl::fromPercentEncoding(entry.toUtf8());
    if (entry.isEmpty()) return {};

    const std::shared_ptr<const SkinArchive> archive =
        resolve_(parts.at(0), parts.at(1));
    if (!archive) return {};

    const QImage img = archive->image(entry);
    if (img.isNull()) return {};

    if (size) *size = img.size();

    const int w = requestedSize.width();
    const int h = requestedSize.height();
    if (w > 0 && h > 0)
        return img.scaled(w, h, Qt::IgnoreAspectRatio, Qt::FastTransformation);
    if (w > 0) return img.scaledToWidth(w, Qt::FastTransformation);
    if (h > 0) return img.scaledToHeight(h, Qt::FastTransformation);
    return img;
}

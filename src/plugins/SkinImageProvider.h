#pragma once

#include <QQuickImageProvider>
#include <QString>

#include <functional>
#include <memory>

class SkinArchive;

class SkinImageProvider : public QQuickImageProvider {
public:
    static constexpr char kProviderId[] = "plugin-archive";

    using Resolver = std::function<std::shared_ptr<const SkinArchive>(
        const QString& pluginId, const QString& settingsKey)>;

    explicit SkinImageProvider(Resolver resolver);

    QImage requestImage(const QString& id, QSize* size,
                        const QSize& requestedSize) override;

private:
    const Resolver resolve_;
};

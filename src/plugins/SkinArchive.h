#pragma once

#include <QHash>
#include <QImage>
#include <QString>
#include <QStringList>

#include <memory>

class SkinArchive {
public:
    static constexpr qint64 kMaxDecodedBytes = 64LL << 20;
    static constexpr qint64 kMaxImagePixels = 64LL << 20;

    static std::shared_ptr<const SkinArchive> load(QByteArray bytes,
                                                   const QString& label,
                                                   QString* error = nullptr);

    QStringList names() const { return names_; }

    QImage image(const QString& name) const { return lookup(images_, name); }

    QString text(const QString& name) const { return lookup(texts_, name); }

private:
    SkinArchive() = default;

    QString fold(const QString& name) const {
        const QString lower = name.toLower();
        return lower.startsWith(prefix_) ? lower.mid(prefix_.size()) : lower;
    }

    template <typename T>
    T lookup(const QHash<QString, T>& from, const QString& name) const {
        const QString lower = name.toLower();
        const auto exact = from.constFind(lower);
        if (exact != from.cend()) return *exact;
        if (prefix_.isEmpty() || !lower.startsWith(prefix_)) return {};
        return from.value(lower.mid(prefix_.size()));
    }

    QStringList names_;
    QString prefix_;
    QHash<QString, QImage> images_;
    QHash<QString, QString> texts_;
};

#pragma once

#include "SkinImageProvider.h"

#include <QByteArray>
#include <QHash>
#include <QJsonArray>
#include <QObject>
#include <QString>
#include <QStringList>

#include <functional>
#include <memory>
#include <mutex>

class SkinArchive;

class PluginArchiveStore {
public:
    explicit PluginArchiveStore(QString pluginId) : id_(std::move(pluginId)) {}

    std::shared_ptr<const SkinArchive> lookup(const QString& pluginId,
                                              const QString& settingsKey) const;

    void put(const QString& settingsKey, std::shared_ptr<const SkinArchive> archive);

private:
    const QString id_;
    mutable std::mutex mutex_;
    QHash<QString, std::shared_ptr<const SkinArchive>> byKey_;
};

class MeloUiArchive : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY changed)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(QStringList names READ names NOTIFY changed)
    Q_PROPERTY(uint generation READ generation NOTIFY changed)
public:
    bool ready() const { return archive_ != nullptr; }
    QString error() const { return error_; }
    QStringList names() const;
    uint generation() const { return generation_; }

    Q_INVOKABLE QString image(const QString& name) const;

    Q_INVOKABLE QString text(const QString& name) const;

    Q_INVOKABLE QString pixel(const QString& name, int x, int y) const;

signals:
    void changed();

private:
    friend class MeloUiArchives;
    MeloUiArchive(QString pluginId, QString settingsKey, QObject* parent);

    void adopt(std::shared_ptr<const SkinArchive> archive, QString error);

    const QString pluginId_, key_;
    std::shared_ptr<const SkinArchive> archive_;
    QString error_;
    QString loadedFrom_;
    bool haveLoaded_ = false;
    unsigned generation_ = 0;
};

class MeloUiArchives : public QObject {
    Q_OBJECT
public:
    using ValueGetter = std::function<QString(const QString& settingsKey)>;

    MeloUiArchives(QString pluginId, ValueGetter valueOf, QObject* parent = nullptr);

    Q_INVOKABLE QObject* get(const QString& settingsKey);

    void setSchema(const QJsonArray& settings);

    void refresh();

    SkinImageProvider::Resolver resolver() const;

private:
    struct FileField {
        QString dir;
        QStringList extensions;
    };

    bool readFileForKey(const QString& settingsKey, const QString& value,
                        QByteArray* bytes, QString* error) const;

    static bool readVerifiedFile(const QString& path, const QString& root,
                                 const QString& label, QByteArray* bytes,
                                 QString* error);

    void reload(const QString& settingsKey, MeloUiArchive* facade);

    const QString id_;
    const QString dataRoot_;
    const ValueGetter valueOf_;
    QHash<QString, FileField> fields_;
    QHash<QString, MeloUiArchive*> facades_;
    const std::shared_ptr<PluginArchiveStore> store_;
};

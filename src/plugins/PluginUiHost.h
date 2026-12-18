#pragma once
#include "SkinImageProvider.h"

#include <QObject>
#include <QString>
#include <QQmlEngine>
#include <QQuickItem>
#include <functional>
#include <memory>

class PluginUiHost : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString pluginId READ pluginId CONSTANT)
public:
    PluginUiHost(QString pluginId, QString pluginDir, QObject* bridge, QObject* parent = nullptr);
    ~PluginUiHost() override;

    QString pluginId() const { return id_; }

    Q_INVOKABLE bool invokeAction(const QString& key);

    bool invokeCommand(const QString& id);

    bool invokeIntercept(const QString& id);

    void setSettingsRefresher(std::function<void()> fn) { refresher_ = std::move(fn); }
    Q_INVOKABLE void refreshSettings();

    void installArchiveProvider(SkinImageProvider::Resolver resolver);

    bool load(const QString& entryQmlRel);

    QQmlEngine* engine() const { return engine_.get(); }
    QObject* pluginRoot() const { return root_.get(); }
    QString errorString() const { return error_; }

    QObject* createWindowContent(const QString& qmlRel, QObject* windowParent);

    QObject* createSlotContent(const QString& qml, QQuickItem* slotGate);

private:
    bool invokeIdHandler(const char* method, const QString& id);

    QString id_, dir_, error_;
    bool archiveProviderInstalled_ = false;
    std::function<void()> refresher_;
    std::unique_ptr<QQmlEngine> engine_;
    std::unique_ptr<QObject> root_;
};

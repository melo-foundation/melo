#pragma once
#include <QHash>
#include <QObject>
#include <QPointer>
#include <QString>

class PluginUiHost;

class PluginUiHub : public QObject {
    Q_OBJECT
public:
    explicit PluginUiHub(QObject* parent = nullptr);

    void add(const QString& id, PluginUiHost* host);
    void clear();
    bool isEmpty() const { return hosts_.isEmpty(); }

    Q_INVOKABLE bool has(const QString& pluginId) const;
    Q_INVOKABLE bool invokeAction(const QString& pluginId, const QString& key);
    Q_INVOKABLE bool invokeCommand(const QString& pluginId, const QString& id);
    Q_INVOKABLE bool invokeIntercept(const QString& pluginId, const QString& id);
    Q_INVOKABLE void refreshSettings(const QString& pluginId);

private:
    QHash<QString, QPointer<PluginUiHost>> hosts_;
};

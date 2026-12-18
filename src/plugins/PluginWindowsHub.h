#pragma once
#include <QList>
#include <QObject>
#include <QVariantList>

class PluginWindowHost;

class PluginWindowsHub : public QObject {
    Q_OBJECT
public:
    explicit PluginWindowsHub(QObject* parent = nullptr);

    void add(PluginWindowHost* host);
    void clear();
    bool isEmpty() const;

    Q_INVOKABLE void setActive(bool on, bool applyOpacity = true);
    Q_INVOKABLE void setFrozen(bool on);
    Q_INVOKABLE QVariantList opacityEntries() const;

private:
    QList<PluginWindowHost*> hosts_;
};

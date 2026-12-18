#pragma once

#include <QHash>
#include <QObject>
#include <QString>
#include <functional>

class QShortcut;

class CommandMap : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool popupTyping READ popupTyping WRITE setPopupTyping NOTIFY popupTypingChanged)
public:
    explicit CommandMap(QObject* parent = nullptr);
    Q_INVOKABLE void setGesture(const QString& gestureId, const QString& commandId);
    Q_INVOKABLE QString commandForGesture(const QString& gestureId) const;
    Q_INVOKABLE bool invoke(const QString& commandId);
    Q_INVOKABLE bool invokeGesture(const QString& gestureId);
    Q_INVOKABLE void setKey(const QString& commandId, const QString& qtSequence);
    Q_INVOKABLE void clearKeys();
    Q_INVOKABLE void setTyping(bool on);
    Q_INVOKABLE void setCapturing(bool on);
    bool popupTyping() const { return popupTyping_; }
    void setPopupTyping(bool on);
    void handleFocusObjectChanged(QObject* focusObject);
    void setPluginInvoker(std::function<bool(const QString& pluginId, const QString& id)> fn);
signals:
    void invoked(const QString& commandId);
    void popupTypingChanged();
private:
    void applyShortcutEnabled(QShortcut* sc, const QString& commandId) const;
    void syncShortcutEnabled();
    bool effectivelyTyping() const;
    QHash<QString, QString> gestureToCommand_;
    QHash<QString, QShortcut*> shortcuts_;
    bool typing_ = false;
    bool capturing_ = false;
    bool haveFocusObject_ = false;
    bool focusTyping_ = false;
    bool popupTyping_ = false;
    std::function<bool(const QString&, const QString&)> pluginInvoker_;
};

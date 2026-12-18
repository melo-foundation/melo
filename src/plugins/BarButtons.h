#pragma once
#include <QObject>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QVariantList>

class BarButtons : public QObject {
    Q_OBJECT
public:
    explicit BarButtons(QObject* parent = nullptr) : QObject(parent) {}

    Q_PROPERTY(uint generation READ generation NOTIFY changed)
    uint generation() const { return generation_; }

    Q_INVOKABLE QVariantList forBar(const QString& bar) const;
    Q_INVOKABLE QVariantList all() const { return buttons_; }

    Q_INVOKABLE bool isHidden(const QString& pluginId, const QString& id) const;
    Q_INVOKABLE void setHidden(const QString& pluginId, const QString& id, bool on);

    Q_INVOKABLE QStringList hiddenKeys() const;
    Q_INVOKABLE void setHiddenKeys(const QStringList& keys);

    void setButtons(const QVariantList& buttons);

signals:
    void changed();

private:
    static QString keyOf(const QString& pluginId, const QString& id);
    void bump() { ++generation_; emit changed(); }
    QVariantList buttons_;
    QSet<QString> hidden_;
    uint generation_ = 0;
};

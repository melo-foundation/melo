#pragma once
#include "Occupancy.h"

#include <QHash>
#include <QObject>
#include <QString>
#include <QStringList>

class SlotMap : public QObject {
    Q_OBJECT
public:
    explicit SlotMap(QObject* parent = nullptr);

    Q_PROPERTY(uint generation READ generation NOTIFY changed)
    uint generation() const { return generation_; }

    Q_PROPERTY(QString hiddenId READ hiddenId CONSTANT)

    static QString hiddenId() { return QStringLiteral("melo:hidden"); }

    Q_INVOKABLE QStringList slotIds() const;

    Q_INVOKABLE QString occupant(const QString& slot) const;
    Q_INVOKABLE void setOccupant(const QString& slot, const QString& pluginId);
    Q_INVOKABLE void clearOccupants();

    Q_INVOKABLE bool isHidden(const QString& slot) const;
    Q_INVOKABLE QString qmlFor(const QString& slot) const;
    Q_INVOKABLE QStringList offersFor(const QString& slot) const;

    void setOffers(const QHash<QString, QHash<QString, QString>>& byPlugin);

signals:
    void changed();

private:
    void bump();
    Occupancy occupancy_;
    QHash<QString, QHash<QString, QString>> offers_;
    uint generation_ = 0;
};

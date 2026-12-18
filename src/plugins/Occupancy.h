#pragma once
#include <QHash>
#include <QSet>
#include <QString>
#include <utility>

class Occupancy {
public:
    explicit Occupancy(QSet<QString> catalog) : catalog_(std::move(catalog)) {}

    bool knows(const QString& id) const { return catalog_.contains(id); }

    void set(const QString& id, const QString& occupant);

    QString occupant(const QString& id) const { return occupant_.value(id); }
    void clear() { occupant_.clear(); }

private:
    const QSet<QString> catalog_;
    QHash<QString, QString> occupant_;
};

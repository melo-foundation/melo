#pragma once
#include "AutoEqLibrary.h"

#include <QAbstractListModel>
#include <QFont>
#include <QHash>
#include <QStringList>
#include <QVariantList>
#include <future>
#include <memory>

class AutoEqList : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(QVariantList head READ head WRITE setHead NOTIFY rowsChanged)
    Q_PROPERTY(QVariantList tail READ tail WRITE setTail NOTIFY rowsChanged)
    Q_PROPERTY(int count READ count NOTIFY countChanged)
    Q_PROPERTY(int revision READ revision NOTIFY rowsChanged)
public:
    enum Role { ValueRole = Qt::UserRole + 1, LabelRole, SubRole };

    explicit AutoEqList(QObject* parent = nullptr);
    ~AutoEqList() override;

    int rowCount(const QModelIndex& parent = {}) const override;
    QVariant data(const QModelIndex& index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    QVariantList head() const { return head_; }
    void setHead(const QVariantList& rows);
    QVariantList tail() const { return tail_; }
    void setTail(const QVariantList& rows);
    int count() const { return rowCount(); }
    int revision() const { return revision_; }

    Q_INVOKABLE void prepare();
    Q_INVOKABLE void release();
    Q_INVOKABLE void filter(const QString& text);
    Q_INVOKABLE QString valueAt(int row) const;
    Q_INVOKABLE int indexOf(const QString& value) const;
    Q_INVOKABLE QString labelOf(const QString& value) const;
    Q_INVOKABLE qreal widest(const QFont& label, const QFont& sub);

signals:
    void rowsChanged();
    void countChanged();
    void readFinished();

private:
    struct Headphones {
        std::shared_ptr<const QList<AutoEqEntry>> held;
        QList<AutoEqEntry> entries;
        QStringList subs;
        QStringList search;
    };
    static std::shared_ptr<const Headphones> build();
    const Headphones& headphones();
    void refilter();
    bool matches(const QVariantMap& row) const;

    QVariantList head_, tail_;
    QList<int> headShown_, shown_, tailShown_;
    QStringList words_;
    int revision_ = 0;
    bool filtered_ = false;
    std::shared_ptr<const Headphones> rows_;
    std::future<std::shared_ptr<const Headphones>> pending_;
    int read_ = 0;
    int dropRead_ = 0;
    QHash<QString, qreal> widest_;
};

#pragma once
#include <QString>
#include <QStringList>

class UpdateRollback {
public:
    static constexpr int kFailedStarts = 3;
    static constexpr int kReadyMs = 10000;

    UpdateRollback(const QString& stateFile, const QString& appImage);

    QString previousPath() const { return appImage_ + QStringLiteral(".previous"); }
    QString previousLabel() const;
    QStringList rolledBack() const { return bad_; }

    bool keepPrevious(QString* error);
    void installed(const QString& key, const QString& label, const QString& previousLabel);
    bool startFailedTooOften();
    void started();
    bool rollBack(QString* error);

    static QString buildLabel(const QString& version, qint64 buildEpoch);

private:
    void load();
    bool save() const;
    bool ours() const;

    QString file_, appImage_;
    QString app_, key_, label_, previousLabel_;
    QStringList bad_;
    int starts_ = 0;
    bool probation_ = false;
    quint64 dev_ = 0, ino_ = 0;
};

#pragma once
#include <QByteArray>
#include <QObject>
#include <QString>

#include "Edition.h"

class DesktopEntry : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool available READ available NOTIFY changed)
    Q_PROPERTY(bool integrated READ integrated WRITE setIntegrated NOTIFY changed)

public:
    explicit DesktopEntry(const QString& appImage, QObject* parent = nullptr);

    static constexpr const char* kOwnerKey = "X-Melo-AppImage";

    static QString appsDir();
    static QString entryFile(bool preview = kMeloPreview);
    static QString iconName(bool preview = kMeloPreview);
    static QString iconFile(bool preview = kMeloPreview);
    static QByteArray render(const QByteArray& tmpl, const QString& appImage, bool preview = kMeloPreview);
    static QString quoteExec(const QString& path);
    static QString execProgram(const QString& value);
    static bool ownedBy(const QByteArray& entry);
    static bool runs(const QByteArray& entry, const QString& appImage);
    static QByteArray retarget(const QByteArray& entry, const QString& appImage);

    bool available() const { return available_; }
    bool integrated() const { return integrated_; }
    void setIntegrated(bool on);

signals:
    void changed();

private:
    void refresh();
    bool write();
    void remove();
    void notifyMenus();

    QString appImage_;
    bool available_ = false;
    bool integrated_ = false;
};

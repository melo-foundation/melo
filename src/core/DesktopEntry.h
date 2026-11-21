#pragma once
#include <QByteArray>
#include <QObject>
#include <QString>

// The running AppImage's entry in the applications menu: melo.desktop and its
// icon under $XDG_DATA_HOME, running the AppImage where it is. melo writes,
// rewrites and removes only a file carrying its own key.
class DesktopEntry : public QObject {
    Q_OBJECT
    // an AppImage that melo may add: no other integrator's entry runs it
    Q_PROPERTY(bool available READ available NOTIFY changed)
    Q_PROPERTY(bool integrated READ integrated WRITE setIntegrated NOTIFY changed)

public:
    // `appImage` is the running file; empty means not an AppImage
    explicit DesktopEntry(const QString& appImage, QObject* parent = nullptr);

    static constexpr const char* kOwnerKey = "X-Melo-AppImage";

    static QString appsDir();
    static QString entryFile();
    static QString iconFile();
    // the entry for `appImage`, from melo's own melo.desktop
    static QByteArray render(const QByteArray& tmpl, const QString& appImage);
    // `path` as an Exec program, quoted and escaped for a desktop file
    static QString quoteExec(const QString& path);
    // the program of an Exec or TryExec value, unescaped
    static QString execProgram(const QString& value);
    static bool ownedBy(const QByteArray& entry);
    // the entry's Exec or TryExec runs `appImage`
    static bool runs(const QByteArray& entry, const QString& appImage);
    // every Exec and TryExec program set to `appImage`; unchanged when they already are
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
    // the menu re-reads; best-effort
    void notifyMenus();

    QString appImage_;
    bool available_ = false;
    bool integrated_ = false;
};

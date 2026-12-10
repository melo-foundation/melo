#include "PortalDialog.h"
#include "PortalParent.h"
#include "../plugins/PluginJsGuard.h"

#include <QDBusArgument>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusMetaType>
#include <QDBusPendingCall>
#include <QDBusPendingCallWatcher>
#include <QDBusPendingReply>
#include <QDBusObjectPath>
#include <QUrl>
#include <QWindow>

#if __has_include(<QtGui/private/qdesktopunixservices_p.h>)
#include <QtGui/private/qdesktopunixservices_p.h>
#include <QtGui/private/qguiapplication_p.h>
#include <qpa/qplatformintegration.h>
#define MELO_PORTAL_SERVICES
#endif

// portal filter wire types: a(sa(us)) — (name, [(kind, pattern)...]),
// kind 0 = glob pattern
using PortalFilterCondition = QPair<uint, QString>;
using PortalFilter = QPair<QString, QList<PortalFilterCondition>>;
using PortalFilterList = QList<PortalFilter>;
Q_DECLARE_METATYPE(PortalFilterCondition)
Q_DECLARE_METATYPE(PortalFilter)
Q_DECLARE_METATYPE(PortalFilterList)

static QDBusArgument& operator<<(QDBusArgument& arg, const PortalFilterCondition& c) {
    arg.beginStructure();
    arg << c.first << c.second;
    arg.endStructure();
    return arg;
}
static const QDBusArgument& operator>>(const QDBusArgument& arg, PortalFilterCondition& c) {
    arg.beginStructure();
    arg >> c.first >> c.second;
    arg.endStructure();
    return arg;
}
static QDBusArgument& operator<<(QDBusArgument& arg, const PortalFilter& f) {
    arg.beginStructure();
    arg << f.first << f.second;
    arg.endStructure();
    return arg;
}
static const QDBusArgument& operator>>(const QDBusArgument& arg, PortalFilter& f) {
    arg.beginStructure();
    arg >> f.first >> f.second;
    arg.endStructure();
    return arg;
}

// one receiver per request: owns the Response subscription for its handle
class PortalRequestReceiver : public QObject {
    Q_OBJECT
public:
    PortalRequestReceiver(PortalDialog* owner, const QString& tag, const QString& handle)
        : QObject(owner), owner_(owner), tag_(tag), handle_(handle) {
        QDBusConnection::sessionBus().connect(
            QStringLiteral("org.freedesktop.portal.Desktop"), handle_,
            QStringLiteral("org.freedesktop.portal.Request"),
            QStringLiteral("Response"),
            this, SLOT(handleResponse(uint,QVariantMap)));
    }
public slots:
    void handleResponse(uint code, const QVariantMap& results) {
        QDBusConnection::sessionBus().disconnect(
            QStringLiteral("org.freedesktop.portal.Desktop"), handle_,
            QStringLiteral("org.freedesktop.portal.Request"),
            QStringLiteral("Response"),
            this, SLOT(handleResponse(uint,QVariantMap)));
        if (code == 0) {
            QStringList paths;
            for (const QString& u : results.value(QStringLiteral("uris")).toStringList())
                paths.append(QUrl(u).toLocalFile());
            paths.removeAll(QString());
            if (!paths.isEmpty()) emit owner_->picked(tag_, paths);
            else emit owner_->cancelled(tag_);
        } else {
            emit owner_->cancelled(tag_);
        }
        deleteLater();
    }
private:
    PortalDialog* owner_;
    QString tag_;
    QString handle_;
};

PortalDialog::PortalDialog(QObject* parent) : QObject(parent) {
    qDBusRegisterMetaType<PortalFilterCondition>();
    qDBusRegisterMetaType<QList<PortalFilterCondition>>();
    qDBusRegisterMetaType<PortalFilter>();
    qDBusRegisterMetaType<PortalFilterList>();
}

void PortalDialog::openFile(const QString& tag, const QString& title,
                            const QString& filterName, const QStringList& patterns,
                            bool multiple) {
    if (meloRefuseFromPlugin("Portal.openFile")) return;
    QVariantMap options;
    options.insert(QStringLiteral("multiple"), multiple);
    if (!patterns.isEmpty()) {
        PortalFilterList filters;
        QList<PortalFilterCondition> conds;
        for (const QString& p : patterns) conds.append({0u, p});
        filters.append({filterName, conds});
        options.insert(QStringLiteral("filters"), QVariant::fromValue(filters));
    }

    request(QStringLiteral("OpenFile"), tag, title, options);
}

// Qt's own: "wayland:" + an xdg-foreign export of the toplevel, or "x11:" + its id
QString PortalDialog::parentHandle(QWindow* w) const {
    if (!w) return QString();
#ifdef MELO_PORTAL_SERVICES
    if (auto* services = dynamic_cast<QDesktopUnixServices*>(QGuiApplicationPrivate::platformIntegration()->services()))
        return services->portalWindowIdentifier(w);
    return QString();
#else
    if (QGuiApplication::platformName() == QLatin1String("xcb"))
        return QStringLiteral("x11:") + QString::number(w->winId(), 16);
    return QString();
#endif
}

void PortalDialog::request(const QString& method, const QString& tag, const QString& title,
                           const QVariantMap& options) {
    QDBusMessage msg = QDBusMessage::createMethodCall(
        QStringLiteral("org.freedesktop.portal.Desktop"),
        QStringLiteral("/org/freedesktop/portal/desktop"),
        QStringLiteral("org.freedesktop.portal.FileChooser"), method);
    // the compositor keeps a parented dialog above its window, pinned or not
    msg << parentHandle(portalParentWindow()) << title << options;
    QDBusPendingCall call = QDBusConnection::sessionBus().asyncCall(msg);
    auto* watcher = new QDBusPendingCallWatcher(call, this);
    connect(watcher, &QDBusPendingCallWatcher::finished, this,
            [this, tag](QDBusPendingCallWatcher* w) {
        w->deleteLater();
        QDBusPendingReply<QDBusObjectPath> reply = *w;
        if (reply.isError()) { emit cancelled(tag); return; }
        new PortalRequestReceiver(this, tag, reply.value().path());
    });
}

void PortalDialog::saveFile(const QString& tag, const QString& title,
                            const QString& suggestedName, const QString& filterName,
                            const QStringList& patterns) {
    if (meloRefuseFromPlugin("Portal.saveFile")) return;
    QVariantMap options;
    if (!suggestedName.isEmpty())
        options.insert(QStringLiteral("current_name"), suggestedName);
    if (!patterns.isEmpty()) {
        PortalFilterList filters;
        QList<PortalFilterCondition> conds;
        for (const QString& p : patterns) conds.append({0u, p});
        filters.append({filterName, conds});
        options.insert(QStringLiteral("filters"), QVariant::fromValue(filters));
    }

    request(QStringLiteral("SaveFile"), tag, title, options);
}


#include "PortalDialog.moc"

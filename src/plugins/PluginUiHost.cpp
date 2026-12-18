#include "PluginUiHost.h"
#include "PluginImportDir.h"
#include "PluginJsGuard.h"
#include <QMetaMethod>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickWindow>
#include <QDir>
#include <QFileInfo>
#include <QVariant>
#include <cstdio>

static bool shadowsInjectedName(const QString& pluginDir, const QString& rel, QString* err) {
    const QDir d(QFileInfo(QDir(pluginDir).filePath(rel)).absolutePath());
    const QStringList siblings = d.entryList(QStringList{QStringLiteral("*.qml")}, QDir::Files);
    for (const QString& name : siblings) {
        const QString base = QFileInfo(name).completeBaseName();
        for (const QLatin1String injected : { QLatin1String("Plugin"), QLatin1String("MeloUi") }) {
            if (base != injected) continue;
            if (err)
                *err = QStringLiteral(
                    "%1 must not contain a file named %2.qml: QML registers every .qml file in a "
                    "directory as a type of the same name, and that type shadows the injected %2 "
                    "object — every %2.<member> read in a qml file loaded from that directory would "
                    "silently be undefined. Rename the file.")
                    .arg(d.absolutePath(), base);
            return true;
        }
    }
    return false;
}

PluginUiHost::PluginUiHost(QString pluginId, QString pluginDir, QObject* bridge, QObject* parent)
    : QObject(parent), id_(std::move(pluginId)), dir_(std::move(pluginDir)) {
    const QString importDir = meloPluginImportDir();
    if (importDir.isEmpty()) {
        error_ = QStringLiteral("curated plugin import directory not found — refusing to load plugin QML");
        std::fprintf(stderr, "[plugin:%s] %s\n", qPrintable(id_), qPrintable(error_));
        return;
    }
    engine_ = std::make_unique<QQmlEngine>();
    meloRegisterPluginEngine(engine_.get());
    engine_->setImportPathList(QStringList{importDir});
    engine_->rootContext()->setContextProperty(QStringLiteral("MeloUi"), bridge);

    engine_->setOutputWarningsToStandardError(false);
    connect(engine_.get(), &QQmlEngine::warnings, this,
            [this](const QList<QQmlError>& errs) {
        for (const auto& e : errs)
            std::fprintf(stderr, "[plugin:%s] %s\n",
                         qPrintable(id_), qPrintable(e.toString()));
    });
}

PluginUiHost::~PluginUiHost() {
    while (!children().isEmpty())
        delete children().first();
    root_.reset();
    meloUnregisterPluginEngine(engine_.get());
}

bool PluginUiHost::load(const QString& entryQmlRel) {
    if (!engine_) return false;
    error_.clear();
    if (entryQmlRel.isEmpty()) return true;
    if (shadowsInjectedName(dir_, entryQmlRel, &error_)) {
        std::fprintf(stderr, "[plugin:%s] entry %s\n",
                     qPrintable(id_), qPrintable(error_));
        return false;
    }
    QQmlComponent c(engine_.get(), QUrl::fromLocalFile(QDir(dir_).filePath(entryQmlRel)));
    if (c.isError()) { error_ = c.errorString(); return false; }
    std::unique_ptr<QObject> created(c.create());
    if (!created) { error_ = c.errorString(); return false; }
    engine_->rootContext()->setContextProperty(QStringLiteral("Plugin"), created.get());
    root_ = std::move(created);
    return true;
}

bool PluginUiHost::invokeAction(const QString& key) {
    if (!root_ || key.isEmpty()) return false;
    const QMetaObject* mo = root_->metaObject();
    const int idx = mo->indexOfMethod(QString(key + QStringLiteral("()")).toUtf8().constData());
    if (idx < 0) return false;
    const QMetaMethod m = mo->method(idx);
    if (m.methodType() != QMetaMethod::Signal && m.methodType() != QMetaMethod::Method)
        return false;
    if (m.enclosingMetaObject() == &QObject::staticMetaObject) return false;
    if (m.attributes() & QMetaMethod::Cloned) return false;
    return m.invoke(root_.get(), Qt::DirectConnection);
}

bool PluginUiHost::invokeIdHandler(const char* method, const QString& id) {
    if (!root_ || id.isEmpty()) return false;
    const QMetaObject* mo = root_->metaObject();
    if (QObject::staticMetaObject.indexOfMethod(
            QString(id + QStringLiteral("()")).toUtf8().constData()) >= 0)
        return false;
    int idx = mo->indexOfMethod(QString("%1(QString)").arg(method).toUtf8().constData());
    if (idx < 0) idx = mo->indexOfMethod(QString("%1(QVariant)").arg(method).toUtf8().constData());
    if (idx < 0) return false;
    const QMetaMethod m = mo->method(idx);
    if (m.methodType() == QMetaMethod::Constructor)
        return false;
    if (m.enclosingMetaObject() == &QObject::staticMetaObject) return false;
    if (m.attributes() & QMetaMethod::Cloned) return false;
    if (m.parameterMetaType(0).id() == QMetaType::QString)
        return m.invoke(root_.get(), Qt::DirectConnection, Q_ARG(QString, id));
    QVariant arg(id);
    return m.invoke(root_.get(), Qt::DirectConnection, Q_ARG(QVariant, arg));
}

bool PluginUiHost::invokeCommand(const QString& id) {
    return invokeIdHandler("command", id);
}

bool PluginUiHost::invokeIntercept(const QString& id) {
    return invokeIdHandler("intercept", id);
}

void PluginUiHost::refreshSettings() {
    if (refresher_) refresher_();
}

void PluginUiHost::installArchiveProvider(SkinImageProvider::Resolver resolver) {
    if (!engine_ || !resolver || archiveProviderInstalled_) return;
    archiveProviderInstalled_ = true;
    engine_->addImageProvider(QString::fromLatin1(SkinImageProvider::kProviderId),
                              new SkinImageProvider(std::move(resolver)));
}

QObject* PluginUiHost::createSlotContent(const QString& qml, QQuickItem* slotGate) {
    if (!engine_ || !slotGate) return nullptr;
    error_.clear();
    if (shadowsInjectedName(dir_, qml, &error_)) {
        std::fprintf(stderr, "[plugin:%s] slot %s\n", qPrintable(id_), qPrintable(error_));
        return nullptr;
    }
    QQmlComponent c(engine_.get(), QUrl::fromLocalFile(QDir(dir_).filePath(qml)));
    if (c.isError()) { error_ = c.errorString(); return nullptr; }
    std::unique_ptr<QObject> o(c.create(engine_->rootContext()));
    if (!o) { error_ = c.errorString(); return nullptr; }
    auto* item = qobject_cast<QQuickItem*>(o.get());
    if (!item) {
        error_ = QStringLiteral("slot qml is not a visual item");
        std::fprintf(stderr, "[plugin:%s] %s\n", qPrintable(id_), qPrintable(error_));
        return nullptr;
    }
    item->setParentItem(slotGate);
    o->setParent(this);
    return o.release();
}

QObject* PluginUiHost::createWindowContent(const QString& qmlRel, QObject* windowParent) {
    if (!engine_) return nullptr;
    error_.clear();
    if (shadowsInjectedName(dir_, qmlRel, &error_)) {
        std::fprintf(stderr, "[plugin:%s] window %s\n", qPrintable(id_), qPrintable(error_));
        return nullptr;
    }
    if (windowParent) {
        QQmlEngine* parentEngine = qmlEngine(windowParent);
        if (parentEngine && parentEngine != engine_.get()) {
            error_ = QStringLiteral("refusing to attach plugin content to an object from another QML engine");
            std::fprintf(stderr, "[plugin:%s] %s\n", qPrintable(id_), qPrintable(error_));
            return nullptr;
        }
    }
    QQuickItem* parentItem = qobject_cast<QQuickItem*>(windowParent);
    if (!parentItem)
        if (auto* w = qobject_cast<QQuickWindow*>(windowParent))
            parentItem = w->contentItem();

    QQmlComponent c(engine_.get(), QUrl::fromLocalFile(QDir(dir_).filePath(qmlRel)));
    if (c.isError()) { error_ = c.errorString(); return nullptr; }
    std::unique_ptr<QObject> o(c.create(engine_->rootContext()));
    if (!o) { error_ = c.errorString(); return nullptr; }

    if (auto* item = qobject_cast<QQuickItem*>(o.get())) {
        if (windowParent && !parentItem) {
            error_ = QStringLiteral("cannot attach plugin content: window parent is neither a QQuickItem nor a QQuickWindow");
            std::fprintf(stderr, "[plugin:%s] %s\n", qPrintable(id_), qPrintable(error_));
            return nullptr;
        }
        if (parentItem)
            item->setParentItem(parentItem);
    }
    o->setParent(this);
    return o.release();
}

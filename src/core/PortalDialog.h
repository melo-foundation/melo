#pragma once
#include <QObject>
#include <QStringList>
#include <QVariantMap>

class QWindow;

class PortalDialog : public QObject {
    Q_OBJECT
public:
    explicit PortalDialog(QObject* parent = nullptr);

    Q_INVOKABLE void openFile(const QString& tag, const QString& title,
                              const QString& filterName, const QStringList& patterns,
                              bool multiple);
    Q_INVOKABLE void openFolder(const QString& tag, const QString& title);
    Q_INVOKABLE void saveFile(const QString& tag, const QString& title,
                              const QString& suggestedName, const QString& filterName,
                              const QStringList& patterns);

signals:
    void picked(const QString& tag, const QStringList& paths);
    void cancelled(const QString& tag);

#ifndef Q_OS_WIN
protected:
    virtual QString parentHandle(QWindow* w) const;
#endif

private:
    void openWith(const QString& tag, const QString& title, const QVariantMap& options);
    void request(const QString& method, const QString& tag, const QString& title,
                 const QVariantMap& options);
};

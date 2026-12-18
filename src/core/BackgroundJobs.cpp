#include "BackgroundJobs.h"
#include <QCoreApplication>
#include <QGuiApplication>
#include <QEvent>
#include <QTimer>
#include <cstdio>

void BackgroundJobs::read(const QJsonObject& s) {
    const bool scan = s.value("scan").toBool(), all = s.value("downloadAll").toBool();
    if (scan == scanning_ && all == downloadingAll_) return;
    scanning_ = scan;
    downloadingAll_ = all;
    if (finishing_) { scanned_ |= scan; downloadedAll_ |= all; }
    emit changed();
    maybeEnd();
}

void BackgroundJobs::finishInBackground() {
    if (finishing_) return;
    finishing_ = true;
    scanned_ = scanning_;
    downloadedAll_ = downloadingAll_;
    std::fprintf(stderr, "[jobs] finishing in the background:%s%s\n", scanning_ ? " scan" : "",
                 downloadingAll_ ? " download-all" : "");
    if (quitOnLastWindowClosed) quitOnLastWindowClosed(false);
    else QGuiApplication::setQuitOnLastWindowClosed(false);
    hidden_.clear();
    const QList<QWindow*> all = windows ? windows() : QGuiApplication::topLevelWindows();
    for (QWindow* w : all)
        if (w && w->isVisible()) { hidden_.append(w); w->hide(); }
    emit finishingChanged();
    maybeEnd();
}

bool BackgroundJobs::reattach() {
    if (!finishing_) return false;
    finishing_ = false;
    std::fprintf(stderr, "[jobs] another launch: windows back, the jobs run on\n");
    if (quitOnLastWindowClosed) quitOnLastWindowClosed(true);
    else QGuiApplication::setQuitOnLastWindowClosed(true);
    for (const QPointer<QWindow>& w : hidden_)
        if (w) w->show();
    hidden_.clear();
    emit finishingChanged();
    return true;
}

void BackgroundJobs::maybeEnd() {
    if (!finishing_ || busy()) return;
    const QString done = scanned_ && downloadedAll_ ? QStringLiteral("Library scan and Download all finished")
                       : downloadedAll_ ? QStringLiteral("Download all finished")
                       : scanned_ ? QStringLiteral("Library scan finished") : QString();
    std::fprintf(stderr, "[jobs] finished in the background: quitting\n");
    if (!done.isEmpty() && notifyDone) notifyDone(done);
    if (quit) quit();
    else QTimer::singleShot(0, qApp, [] { QCoreApplication::quit(); });
}

bool BackgroundJobs::eventFilter(QObject* o, QEvent* e) {
    if (e->type() == QEvent::Quit && o == QCoreApplication::instance() && !quitting_) {
        quitting_ = true;
        emit quittingChanged();
        QTimer::singleShot(0, this, [this] { quitting_ = false; emit quittingChanged(); });
    }
    return false;
}

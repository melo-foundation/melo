#include "DragOutcome.h"

#include <QGuiApplication>
#include <QTimer>
#include <atomic>
#include <cstring>

#ifdef Q_OS_WIN
#include <windows.h>
#endif

#ifdef MELO_HAVE_SIGNAL_SPY
#include <QMetaMethod>
#include <QtCore/private/qobject_p.h>

namespace {
// Wayland: QtWayland emits dndDropped for wl_data_source.dnd_drop_performed and then
// drops it; Esc sends only cancelled. Qt's one signal-spy slot, chained to any holder.
std::atomic<bool> g_dropped{false};
std::atomic<QSignalSpyCallbackSet*> g_prev{nullptr};
// the data source's class and its dndDropped index, published together on first sight
struct Source { const QMetaObject* meta; int dropIndex; };
std::atomic<const Source*> g_source{nullptr};

// the signal index Qt passes the callback counts signals only, in method order
int signalIndexOf(const QMetaObject* mo, const char* name) {
    int n = 0;
    for (int i = 0; i < mo->methodCount(); ++i) {
        const QMetaMethod m = mo->method(i);
        if (m.methodType() != QMetaMethod::Signal) continue;
        if (m.name() == name) return n;
        ++n;
    }
    return -1;
}

// a holder chained under us that chains back to us again calls us once, not forever
thread_local bool t_inPrev = false;
template <typename F> void chain(F call) {
    if (t_inPrev) return;
    QSignalSpyCallbackSet* p = g_prev.load(std::memory_order_acquire);
    if (!p) return;
    t_inPrev = true;
    call(*p);
    t_inPrev = false;
}

void onSignal(QObject* caller, int index, void** argv) {
    if (t_inPrev) return;
    const QMetaObject* mo = caller->metaObject();
    const Source* src = g_source.load(std::memory_order_acquire);
    if (src) {
        if (mo == src->meta && index == src->dropIndex) g_dropped = true;
    } else if (std::strcmp(mo->className(), "QtWaylandClient::QWaylandDataSource") == 0) {
        static const Source found{mo, signalIndexOf(mo, "dndDropped")};
        g_source.store(&found, std::memory_order_release);
        if (index == found.dropIndex) g_dropped = true;
    }
    chain([&](QSignalSpyCallbackSet& p) { if (p.signal_begin_callback) p.signal_begin_callback(caller, index, argv); });
}
void onSignalEnd(QObject* caller, int index) {
    chain([&](QSignalSpyCallbackSet& p) { if (p.signal_end_callback) p.signal_end_callback(caller, index); });
}
void onSlot(QObject* caller, int index, void** argv) {
    chain([&](QSignalSpyCallbackSet& p) { if (p.slot_begin_callback) p.slot_begin_callback(caller, index, argv); });
}
void onSlotEnd(QObject* caller, int index) {
    chain([&](QSignalSpyCallbackSet& p) { if (p.slot_end_callback) p.slot_end_callback(caller, index); });
}
QSignalSpyCallbackSet g_ours{onSignal, onSlot, onSignalEnd, onSlotEnd};

// installed means on top: a holder that replaced the hook without chaining back is chained under a new install
void install() {
    g_dropped = false;
    QSignalSpyCallbackSet* top = qt_signal_spy_callback_set.loadAcquire();
    if (top == &g_ours) return;
    g_prev.store(top, std::memory_order_release);
    qt_register_signal_spy_callbacks(&g_ours);
}
// Qt runs a QML handler before it reads the hook and then reads it unchecked: the hook
// goes from the event loop, never from inside a signal. Only from the top of the chain.
void uninstall() {
    if (qt_signal_spy_callback_set.loadAcquire() != &g_ours) return;
    qt_register_signal_spy_callbacks(g_prev.load(std::memory_order_acquire));
    g_prev.store(nullptr, std::memory_order_release);
}
} // namespace
bool DragOutcome::watchesWayland() { return true; }
#else
namespace {
std::atomic<bool> g_dropped{false};
void install() { g_dropped = false; }
void uninstall() {}
} // namespace
bool DragOutcome::watchesWayland() { return false; }
#endif

DragOutcome::~DragOutcome() { uninstall(); }

void DragOutcome::begin() {
    set(false);
    armed_ = true;
    install();
}

void DragOutcome::end() { finish(QGuiApplication::platformName()); }

void DragOutcome::finish(const QString& platform) {
    if (!armed_) { set(false); return; }
    armed_ = false;
    QTimer::singleShot(0, this, [this] { if (!armed_) uninstall(); });
    if (platform.startsWith(QLatin1String("wayland"))) { set(g_dropped.load()); return; }
    // X11 and Windows: a release outside lets the button go; Esc ends the drag with it still held
#ifdef Q_OS_WIN
    const bool held = (GetAsyncKeyState(VK_LBUTTON) | GetAsyncKeyState(VK_RBUTTON)) & 0x8000;
#else
    const bool held = QGuiApplication::mouseButtons() != Qt::NoButton;
#endif
    set(!held);
}

void DragOutcome::set(bool v) {
    if (dropPerformed_ == v) return;
    dropPerformed_ = v;
    emit dropPerformedChanged();
}

#pragma once
#include <QObject>
#include <QRegion>
#include <QHash>

#include "BlurSupport.h"

class QWindow;
struct wl_display;
struct wl_event_queue;
struct wl_registry;
struct wl_compositor;
struct ext_background_effect_manager_v1;
struct ext_background_effect_surface_v1;
struct org_kde_kwin_blur_manager;
struct org_kde_kwin_contrast_manager;
struct org_kde_kwin_blur;
struct org_kde_kwin_contrast;

class WaylandBlur : public QObject {
    Q_OBJECT
public:
    static WaylandBlur* instance();

    bool available() const { return support_.blur(); }
    bool contrastAvailable() const { return support_.contrast() && contrastMgr_; }
    BlurSupport::Path path() const { return support_.path(); }

    void setBlur(QWindow* w, bool on, const QRegion& region, bool followShape = false);
    void setContrast(QWindow* w, bool on, double contrast, double saturation,
                     const QRegion& region);

    void global_(quint32 name, const char* iface, quint32 version);
    void globalRemove_(quint32 name);
    void capabilities_(quint32 flags);

signals:
    void availabilityChanged();

protected:
    bool eventFilter(QObject* obj, QEvent* ev) override;

private:
    WaylandBlur();
    struct wl_surface* surfaceFor(QWindow* w) const;
    void dropHandles(QWindow* w);
    void track(QWindow* w);
    void applyBlur(QWindow* w);
    void applyContrast(QWindow* w);
    void reapplyAll();
    void supportChanged(const BlurSupport& before, bool contrastBefore);
    void debug(const char* fmt, ...) const;

    struct State {
        bool applied = false;
        bool blurOn = false;
        bool followShape = false;
        QRegion blurRegion;
        bool contrastOn = false;
        double contrast = 1, saturation = 1;
        QRegion contrastRegion;
    };
    QHash<QWindow*, State> states_;

    wl_display* display_ = nullptr;
    wl_event_queue* queue_ = nullptr;
    wl_registry* registry_ = nullptr;
    wl_compositor* compositor_ = nullptr;
    ext_background_effect_manager_v1* extMgr_ = nullptr;
    org_kde_kwin_blur_manager* blurMgr_ = nullptr;
    org_kde_kwin_contrast_manager* contrastMgr_ = nullptr;
    quint32 extName_ = 0, blurName_ = 0, contrastName_ = 0;
    BlurSupport support_;

    QHash<QWindow*, ext_background_effect_surface_v1*> exts_;
    QHash<QWindow*, org_kde_kwin_blur*> blurs_;
    QHash<QWindow*, org_kde_kwin_contrast*> contrasts_;
};

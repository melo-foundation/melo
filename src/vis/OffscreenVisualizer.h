#pragma once
#include "MeloEngineOnly.h"
#include <QImage>
#include <QMutex>
#include <QPointer>
#include <QQuickRhiItem>
#include <QStringList>
#include <QThread>
#include <atomic>
#include <memory>

class QOffscreenSurface;
class VisWorker;

// Whether the visualizer can run this session, for QML: false without OpenGL 3.3, after a
// crash the marker caught (VisualizerSafe.h), or once it failed while running.
class VisualizerStatus : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool available READ available NOTIFY availableChanged)
    Q_PROPERTY(QString reason READ reason NOTIFY availableChanged)
public:
    static VisualizerStatus* instance() { static VisualizerStatus s; return &s; }
    bool available() const { return available_; }
    QString reason() const { return reason_; }
    void setUnavailable(const QString& why);
    void setAvailable(bool on, const QString& why = {}) {
        available_ = on;
        reason_ = why;
    }
signals:
    void availableChanged();
private:
    bool available_ = false;
    QString reason_;
};

// The visualizer on a scene graph that is not OpenGL (Direct3D 11 on Windows): projectM draws in
// an OpenGL context of its own on a thread of its own, and each frame is read back and uploaded
// into the item's texture. A driver that fails takes only the visualizer with it. The same
// properties and calls as VisualizerItem, so QML is one either way.
class OffscreenVisualizer : public QQuickRhiItem {
    Q_OBJECT
    Q_PROPERTY(QStringList presetNames READ presetNames NOTIFY presetNamesChanged)
    Q_PROPERTY(QString currentPreset READ currentPreset NOTIFY currentPresetChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY filterChanged)
public:
    OffscreenVisualizer();
    ~OffscreenVisualizer() override;
    void componentComplete() override {
        QQuickRhiItem::componentComplete();
        meloEngineOwns(this, "VisualizerItem");
    }
    // where the crash marker lives; set once at startup
    static void setConfigDir(const QString& dir);

    Q_INVOKABLE void nextPreset();
    Q_INVOKABLE void prevPreset();
    Q_INVOKABLE void playPresetAt(int i);
    Q_INVOKABLE void setBeatSensitivity(double s);
    Q_INVOKABLE void setPresetDuration(double s);
    Q_INVOKABLE void setShuffle(bool on);
    Q_INVOKABLE void setPresetLocked(bool on);
    Q_INVOKABLE void setPlaying(bool on);

    QStringList presetNames() const { return presetNames_; }
    QString currentPreset() const { return currentPreset_; }
    QString filter() const { return filter_; }
    void setFilter(const QString& code);

    // the latest frame for the renderer (GUI thread under the basic loop); empty if none new
    QImage takeFrame();
    // the most recent rendered frame, kept so a new/resized renderer never flashes black
    QImage lastFrame() const;
    // the next frame at the renderer's texture size, when visible and needed
    void askFrame(QSize size);
    // invalidate cached paused state (after reparenting or texture recreation)
    void resetAsked();
    // from the visualizer's thread, delivered on the GUI thread
    void frameArrived(const QImage& img);
    void presetNamesArrived(const QStringList& names);
    void presetSwitched(int index);

signals:
    void filterChanged();
    void presetNamesChanged();
    void currentPresetChanged();

protected:
    QQuickRhiItemRenderer* createRenderer() override;
    void itemChange(ItemChange change, const ItemChangeData& value) override;

private:
    QThread* thread_ = nullptr;
    VisWorker* worker_ = nullptr;
    QOffscreenSurface* surface_ = nullptr;
    std::shared_ptr<std::atomic<bool>> alive_ = std::make_shared<std::atomic<bool>>(true);
    std::shared_ptr<std::atomic<bool>> abandoned_ = std::make_shared<std::atomic<bool>>(false);
    mutable QMutex frameLock_;
    QImage frame_;
    QImage lastFrame_;
    bool playing_ = true;
    bool forceFrame_ = false;
    QSize askedSize_;
    QString askedFilter_;
    QString filter_;
    QStringList presetNames_;
    QString currentPreset_;
};

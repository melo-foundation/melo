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

    QImage takeFrame();
    QImage lastFrame() const;
    void askFrame(QSize size);
    void resetAsked();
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

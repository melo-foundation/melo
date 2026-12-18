#pragma once
#include "MeloEngineOnly.h"
#include <QQuickFramebufferObject>
#include <QStringList>
#include <atomic>
#include <memory>

class PcmQueue;
struct VisEngine;

class VisualizerItem : public QQuickFramebufferObject {
    Q_OBJECT
public:
    void componentComplete() override {
        QQuickFramebufferObject::componentComplete();
        meloEngineOwns(this, "VisualizerItem");
    }
    Q_PROPERTY(QStringList presetNames READ presetNames NOTIFY presetNamesChanged)
    Q_PROPERTY(QString currentPreset READ currentPreset NOTIFY currentPresetChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY filterChanged)
public:
    VisualizerItem();
    ~VisualizerItem() override;
    Renderer* createRenderer() const override;
    static int enginesBuilt() { return s_engines.load(); }

    static void setPcmQueue(PcmQueue* q) { s_pcm = q; }

    Q_INVOKABLE void nextPreset() { nextPresetRequested_.store(true); }
    Q_INVOKABLE void prevPreset() { prevPresetRequested_.store(true); }
    Q_INVOKABLE void playPresetAt(int i) { presetIdxRequested_.store(i); }
    Q_INVOKABLE void setBeatSensitivity(double s) { beatSensitivity_.store(s); settingsDirty_.store(true); }
    Q_INVOKABLE void setPresetDuration(double s)  { presetDuration_.store(s);  settingsDirty_.store(true); }
    Q_INVOKABLE void setShuffle(bool on)          { shuffle_.store(on);        settingsDirty_.store(true); }
    Q_INVOKABLE void setPresetLocked(bool on)     { presetLocked_.store(on);   settingsDirty_.store(true); }
    Q_INVOKABLE void setPlaying(bool on) {
        const bool was = playing_.exchange(on);
        if (on && !was) update();
    }

    QStringList presetNames() const { return presetNames_; }
    Q_INVOKABLE void setPresetNames(const QStringList& names) {
        presetNames_ = names;
        emit presetNamesChanged();
    }

    QString currentPreset() const { return currentPreset_; }
    QString filter() const { return filter_; }
    void setFilter(const QString& code) {
        if (code == filter_) return;
        filter_ = code;
        emit filterChanged();
        update();
    }
    Q_INVOKABLE void setCurrentPresetIndex(int i) {
        currentIndex_ = i;
        const QString name = presetNames_.value(i);
        if (name == currentPreset_) return;
        currentPreset_ = name;
        emit currentPresetChanged();
    }

    static PcmQueue* s_pcm;
    mutable std::atomic<bool> nextPresetRequested_{false};
    mutable std::atomic<bool> prevPresetRequested_{false};
    mutable std::atomic<int> presetIdxRequested_{-1};
    mutable std::atomic<bool> presetNamesSent_{false};
    mutable std::atomic<bool> settingsDirty_{true};
    mutable std::atomic<double> beatSensitivity_{1.0};
    mutable std::atomic<double> presetDuration_{30.0};
    mutable std::atomic<bool> shuffle_{true};
    mutable std::atomic<bool> presetLocked_{false};
    mutable std::atomic<bool> pumpOn_{true};
    std::atomic<bool> playing_{true};
    std::atomic<int> currentIndex_{-1};
    std::shared_ptr<VisEngine> engine_;
    static std::atomic<int> s_engines;

signals:
    void filterChanged();
    void presetNamesChanged();
    void currentPresetChanged();

protected:
    void itemChange(ItemChange change, const ItemChangeData& value) override;

private:
    QString filter_;
    QStringList presetNames_;
    QString currentPreset_;
};

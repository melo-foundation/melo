#pragma once
#include <cstdio>
#include <QObject>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QTimer>
#include <vector>
#include <mutex>
#include <atomic>

class SpectrumSource : public QObject {
    Q_OBJECT
    Q_PROPERTY(double level READ level NOTIFY levelChanged)
public:
    Q_INVOKABLE void setFrozen(bool on) { frozen_ = on; }
    explicit SpectrumSource(QObject* parent = nullptr);
    ~SpectrumSource() override;

    static void feed(const float* interleaved, std::size_t floatCount);

    Q_INVOKABLE QVariantList bins() const;
    Q_INVOKABLE QVariantList wave() const;
    Q_INVOKABLE int binCount() const { return kBins; }
    const std::vector<float>& binsRaw() const { return bins_; }
    const std::vector<float>& waveRaw() const { return wave_; }
    Q_INVOKABLE int waveCount() const { return kWave; }
    double level() const { return level_; }

    Q_INVOKABLE void request(const QString& owner, bool on);
    bool running() const { return timer_.isActive(); }
    QStringList owners() const { auto l = owners_.values(); l.sort(); return l; }

signals:
    void updated();
    void levelChanged();

private:
    bool frozen_ = false;
    void analyse();

    static constexpr int kFFT  = 1024;
    static constexpr int kBins = kFFT / 2;
    static constexpr int kWave = 256;

    static SpectrumSource* instance_;
    static std::mutex ringMx_;
    static std::vector<float> ring_;
    static std::size_t ringPos_;
    static std::atomic<bool> active_;
    static std::atomic<bool> fed_;
    int unfed_ = 0;
    double level_ = 0.0;

    QSet<QString> owners_;
    QTimer timer_;
    std::vector<float> win_;
    std::vector<float> bins_;
    std::vector<float> wave_;
};

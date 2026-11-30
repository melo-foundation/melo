#pragma once
#include <QObject>
#include <QTimer>
#include <memory>

// melo's stream volume on PipeWire, faded so a jump does not click. PipeWire applies a
// stream's channel volume between two samples; its node-wide volume can ramp instead
// (audioconvert's volumeRampSamples). A change keeps the channel volume, which the desktop's
// mixer shows, at the new level, and ramps the node volume across the difference:
//   up:   channel = new, node = old/new at once (no audible change), then node ramps to 1
//   down: node ramps to new/old, then channel = new, node = 1 at once (no audible change)
// libpipewire is loaded at run time; without it, or before melo's stream exists, set()
// returns false and the caller sets the volume another way.
class PipeWireVolume : public QObject {
    Q_OBJECT
public:
    // `tag` is the value of the melo.output stream property the stream carries
    explicit PipeWireVolume(const QByteArray& tag, QObject* parent = nullptr);
    ~PipeWireVolume() override;
    static constexpr const char* kTagKey = "melo.output";
    bool set(double gain);   // linear gain; false: not reachable, set it another way

private:
    struct Impl;
    std::unique_ptr<Impl> d_;
    QTimer settle_;
    double pending_ = -1;   // a level asked for during a ramp
    float rampTo_ = -1;     // the channel level a ramp down hands over to
    void apply(double gain);
    void finishRamp();
};

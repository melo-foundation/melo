#pragma once
#include "VideoFrameRing.h"
#include <gst/gst.h>
#include <gst/app/gstappsink.h>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

// One track's picture: uridecodebin ! queue ! videoconvert ! appsink, in its
// own pipeline so its preroll, seeks and errors never touch audio. The appsink
// takes the decoder's own NV12 or I420 (videoconvert is a passthrough then,
// 0.08 ms a frame) or RGBA for a build without the planar material.
// The appsink queue is the pacing buffer: six frames, then the decoder waits
// until frameAt() pulls. Frames are picked by the audio deck's position
// (VideoFrameRing), so this deck has no clock.
class VideoDeck {
public:
    enum class Output { Rgba, Planar };
    static constexpr int kReadAheadBytes = 8 << 20;   // fetched ahead of the demuxer over HTTP; ~25 s of 1080p AV1
    explicit VideoDeck(const std::string& uri, Output out = Output::Planar);
    // the picture of a muxed stream an audio deck plays: a branch in `host`, fed through sinkPad()
    VideoDeck(GstBin* host, Output out);
    GstPad* sinkPad() const;          // ref'd; an embedded deck's input
    bool embedded() const { return branch_ != nullptr; }
    GstElement* branch() const { return branch_; }
    void setShown(bool on);           // embedded: off drops the compressed video before decoding
    bool shown() const { return shown_.load(); }
    uint64_t framesIn() const { return framesIn_.load(); }   // compressed frames let into the decoder
    // embedded: the host's audio progress, which paces the picture
    void audioAt(double pts);
    void audioFlushed();
    void audioEnded();
    ~VideoDeck();

    void start();
    bool seekTo(double seconds);
    std::optional<VideoFrame> frameAt(double position);
    bool hasFrame() const { return sawSample_.load(); }
    // a linked video's audio delay, s: the picture shown is this far past the audio
    void setOffset(double s) { offset_.store(s); }
    double offset() const { return offset_.load(); }
    double builtMs() const { return builtMs_; }   // meloLogMs() when the deck was made
    // Seconds of audio frameAt() has asked past the newest picture this deck
    // could give (none, or over 0.5 s old); 0 while it keeps up or has ended.
    double starvedSeconds() const { return starved_.load(); }
    void onFirstFrame(std::function<void()> cb);   // runs now if the first frame already came
    void onSeekLanded(std::function<void()> cb);   // the first frame after each seek; streaming thread
    bool failed();                                 // sticky once the pipeline posts an error
    const char* name() const { return name_.c_str(); }   // "vdeckN"

    static bool joinAllTeardowns();   // and a warm-up still running: false when it is after 10 s
    static int livePipelines();       // separate decks' pipelines not yet freed
    // Opens and closes the codecs' hardware decoders once, on a worker: the
    // first open in a process takes ~1.8 s (NVDEC), which would hold up the first picture.
    static void warmDecoders(const std::vector<std::string>& codecs);
    static std::vector<std::string> hardwareDecoders(const std::vector<std::string>& codecs);

private:
    struct Liveness { std::mutex m; VideoDeck* self = nullptr; };
    static GstFlowReturn onNewSample(GstAppSink* sink, gpointer user);
    static GstFlowReturn onNewPreroll(GstAppSink* sink, gpointer user);
    static void onPadAdded(GstElement* decode, GstPad* pad, gpointer user);
    static GstPadProbeReturn flushProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn gateProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn flushWakeProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static GstPadProbeReturn paceProbe(GstPad* pad, GstPadProbeInfo* info, gpointer user);
    static constexpr double kLead = 0.25;     // s a decoded frame may be ahead of the deck's audio
    static constexpr double kGateLead = 1.0;  // s a compressed frame may be ahead, into the decoder
    struct Pace { std::mutex m; std::condition_variable cv; double audio = -1; uint64_t epoch = 0; bool dead = false;
                  VideoDeck* self = nullptr;
                  bool waitFor(std::unique_lock<std::mutex>& lk, GstPad* pad, uint64_t ep, double ts, double lead); };
    std::shared_ptr<Pace> pace_ = std::make_shared<Pace>();
    static void seekWorker(GstElement* pipeline, gpointer user);
    gpointer newLiveRef();
    static void releaseLiveRef(gpointer p);
    void markArrival();
    VideoFrame wrap(GstSample* sample);
    struct RgbaConverter;
    std::shared_ptr<RgbaConverter> rgba_;   // RGBA twins of planar frames; shared with the frames' closures
    void pullInto(double limit);     // pull from the appsink until a frame is past `limit`
    bool canSeek() const;          // PAUSED or PLAYING: GStreamer drops a seek sent before preroll
    void sendSeek(double seconds);   // a pull-mode seek may read over HTTP, so it runs on a worker

    std::string name_;
    GstElement* pipeline_ = nullptr;
    GstElement* branch_ = nullptr;   // embedded: the bin inside the host deck
    GstElement* gate_ = nullptr;
    std::atomic<bool> shown_{false};
    std::atomic<bool> needKey_{true};
    std::atomic<uint64_t> framesIn_{0};
    GstBus* bus_ = nullptr;
    GstElement* queue_ = nullptr;
    GstElement* appsink_ = nullptr;
    std::shared_ptr<Liveness> live_ = std::make_shared<Liveness>();
    VideoFrameRing ring_{8};
    std::atomic<uint64_t> acceptGen_{0};   // frames pulled now belong to this generation
    std::atomic<double> seekTarget_{-1};   // the latest unsent seek; -1 when none
    std::atomic<bool> seekInFlight_{false};
    std::atomic<bool> seekRefused_{false}; // no more catch-up seeks once one is refused
    std::atomic<bool> sawSample_{false};
    std::atomic<double> offset_{0};
    std::atomic<bool> firstFired_{false};
    std::function<void()> firstFrameCb_;
    std::atomic<double> seekSentMs_{0};    // meloLogMs() of the last sent seek until its first frame
    std::function<void()> seekLandedCb_;
    bool started_ = false;
    bool failed_ = false;
    VideoFrame lastShown_;
    void noteStarved(double position, bool owed);   // under shownMutex_
    double starveFrom_ = -1;    // the position the current starve began at; under shownMutex_
    std::atomic<double> starved_{0};
    double builtMs_ = 0;
    double pendingSeek_ = -1;   // parked until the pipeline can seek; under shownMutex_
    gint64 lastCatchUpUs_ = 0;  // monotonic time of the last catch-up seek; under shownMutex_
    std::mutex shownMutex_;
};

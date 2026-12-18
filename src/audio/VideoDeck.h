#pragma once
#include "SyncMap.h"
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

class VideoDeck {
public:
    enum class Output { Rgba, Planar };
    static constexpr int kReadAheadBytes = 8 << 20;
    explicit VideoDeck(const std::string& uri, Output out = Output::Planar);
    VideoDeck(GstBin* host, Output out);
    GstPad* sinkPad() const;
    bool embedded() const { return branch_ != nullptr; }
    GstElement* branch() const { return branch_; }
    void setShown(bool on);
    bool shown() const { return shown_.load(); }
    uint64_t framesIn() const { return framesIn_.load(); }
    void audioAt(double pts);
    void audioFlushed();
    void audioEnded();
    ~VideoDeck();

    void start();
    bool seekTo(double seconds);
    std::optional<VideoFrame> frameAt(double position);
    bool hasFrame() const { return sawSample_.load(); }
    void setMap(SyncMap m) { std::lock_guard<std::mutex> lk(mapMutex_); map_ = std::move(m); }
    SyncMap map() const { std::lock_guard<std::mutex> lk(mapMutex_); return map_; }
    void setOffset(double s) { setMap(SyncMap::single(s)); }
    double offset() const { std::lock_guard<std::mutex> lk(mapMutex_); return map_.videoAt(0).value_or(0); }
    const std::string& uri() const { return uri_; }
    double builtMs() const { return builtMs_; }
    double starvedSeconds() const { return starved_.load(); }
    void onFirstFrame(std::function<void()> cb);
    void onSeekLanded(std::function<void()> cb);
    bool failed();
    const char* name() const { return name_.c_str(); }

    static bool joinAllTeardowns();
    static int livePipelines();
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
    static constexpr double kLead = 0.25;
    static constexpr double kGateLead = 1.0;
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
    std::shared_ptr<RgbaConverter> rgba_;
    void pullInto(double limit);
    bool canSeek() const;
    void sendSeek(double seconds);

    std::string name_;
    GstElement* pipeline_ = nullptr;
    GstElement* branch_ = nullptr;
    GstElement* gate_ = nullptr;
    std::atomic<bool> shown_{false};
    std::atomic<bool> needKey_{true};
    std::atomic<uint64_t> framesIn_{0};
    GstBus* bus_ = nullptr;
    GstElement* queue_ = nullptr;
    GstElement* appsink_ = nullptr;
    std::shared_ptr<Liveness> live_ = std::make_shared<Liveness>();
    VideoFrameRing ring_{8};
    std::atomic<uint64_t> acceptGen_{0};
    std::atomic<double> seekTarget_{-1};
    std::atomic<bool> seekInFlight_{false};
    std::atomic<bool> seekRefused_{false};
    std::atomic<bool> sawSample_{false};
    mutable std::mutex mapMutex_;
    SyncMap map_ = SyncMap::single(0);
    std::string uri_;
    std::atomic<bool> firstFired_{false};
    std::function<void()> firstFrameCb_;
    std::atomic<double> seekSentMs_{0};
    std::function<void()> seekLandedCb_;
    bool started_ = false;
    bool failed_ = false;
    VideoFrame lastShown_;
    void noteStarved(double position, bool owed);
    double starveFrom_ = -1;
    std::atomic<double> starved_{0};
    double builtMs_ = 0;
    double pendingSeek_ = -1;
    gint64 lastCatchUpUs_ = 0;
    std::mutex shownMutex_;
};

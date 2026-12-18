#include "AudioEngine.h"
#include "Crossfeed.h"
#include "ParametricStage.h"
#include "SourceDeck.h"
#include "CopyAlign.h"
#include "LoudnessMeter.h"
#include "PcmHead.h"
#include "PcmQueue.h"
#include "SpectrumSource.h"
#include "VideoCodecs.h"
#include "VideoDeck.h"
#include "VolumeRamp.h"
#ifdef MELO_PIPEWIRE_VOLUME
#include "PipeWireVolume.h"
#endif

#include <gst/audio/audio.h>
#include <gst/audio/streamvolume.h>
#include <gst/base/gstbasetransform.h>
#include <gst/base/gstaggregator.h>
#include <gst/audio/gstaudiobasesink.h>
#include <gst/audio/gstaudioclock.h>
#include <gst/base/gstbasesink.h>
#include "../core/LogClock.h"
#include "StreamDemux.h"

#include <QElapsedTimer>
#include <QThread>
#include <QUrl>
#ifdef Q_OS_LINUX
#include <sched.h>
#elif defined(Q_OS_WIN)
#include <windows.h>
#endif
#include <algorithm>
#include <cmath>
#include <memory>
#include <mutex>
#include <cstdio>
#include <utility>

#ifdef Q_OS_WIN
static constexpr const char* kPlatformSink = "wasapi2sink";
static constexpr gint64 kSinkBufferUs = 100000;
#else
static constexpr const char* kPlatformSink = "pulsesink";
static constexpr gint64 kSinkBufferUs = 80000;
#endif
static constexpr gint64 kSinkLatencyUs = 20000;
static constexpr const char* kOutputTag = "main";
static std::string factoryOf(GstElement* e);
static void tunePlatformSink(GstElement* e);

static SyncMap switchedMap(const SyncMap& map, double shift) {
    SyncMap out = map.shifted(shift);
    if (map.empty() || map.segments().front().from > 0 || shift <= 0) return out;
    std::vector<SyncSegment> segs = out.segments();
    SyncSegment& head = segs.front();
    const bool open = head.to <= head.from;
    head.videoAt -= head.from;
    head.from = 0;
    if (open) head.to = 0;
    return SyncMap(std::move(segs));
}

static bool hasProperty(GstElement* e, const char* name);

AudioEngine::AudioEngine(PcmQueue& vizQueue, QObject* parent)
    : QObject(parent), vizQueue_(vizQueue) {
    alive_->engine = this;
    deviceOf_ = [](GstElement* sink) {
        if (!hasProperty(sink, "current-device")) return QString();
        gchar* dev = nullptr;
        g_object_get(sink, "current-device", &dev, nullptr);
        const QString out = QString::fromUtf8(dev);
        g_free(dev);
        return out;
    };
    deviceReads_.setMaxThreadCount(1);
    pathTimer_.setSingleShot(true);
    pathTimer_.setInterval(200);
    connect(&pathTimer_, &QTimer::timeout, this, &AudioEngine::settlePath);
    meloRegisterParametric();
    meloRegisterCrossfeed();
    buildPipeline();
    videoCodecs_ = videoCodecPreference([](const char* f) {
        GstElementFactory* e = gst_element_factory_find(f);
        if (e) gst_object_unref(e);
        return e != nullptr;
    });

    posTimer_.setInterval(250);
    connect(&posTimer_, &QTimer::timeout, this, [this] {
        if (copyCutAt_ >= 0 && !copyCutHeld()) copyCutAt_ = -1;
        if ((current_ || incoming_) && !paused_) schedulePath();
        settleJoin();
        watchStuckSeeks();
        if (!incoming_)
            retiring_.erase(std::remove_if(retiring_.begin(), retiring_.end(), [](const auto& r) { return r->drained(); }),
                            retiring_.end());
        SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
        if (!d || paused_) { stallTicks_ = 0; return; }
        const double pos = position();
        if (!currentEnded_) watchStall(pos);
        watchVideo();
        sampleOutputLead();
        const double dur = duration();
        if (dur > 0) d->setKnownDuration(dur);
        emit positionTick(pos, dur);
    });
    posTimer_.start();

    gainWatch_.setInterval(100);
    connect(&gainWatch_, &QTimer::timeout, this, [this] {
        const bool settled = !current_ || current_->gainSettled();
        if (settled && gainSettledTick_) {
            gainWatch_.stop();
            followNeutral();
        }
        gainSettledTick_ = settled;
    });

    fadeTimer_.setInterval(50);
    connect(&fadeTimer_, &QTimer::timeout, this, &AudioEngine::onFadeTick);
    switchTimer_.setInterval(10);
    connect(&switchTimer_, &QTimer::timeout, this, &AudioEngine::tickSwitch);

    drainTimer_.setInterval(10);
    connect(&drainTimer_, &QTimer::timeout, this, [this] {
        if (!drainLoad_ || !tailDrained()) return;
        const DeckSpec spec = *drainLoad_;
        const double endAt = drainEndAt_;
        const bool stayPaused = paused_;
        std::fprintf(stderr, "[%9.1f] [audio] tail played out after %.0f ms\n", meloLogMs(), meloLogMs() - drainStartMs_);
        std::optional<PendingListen> listen = std::exchange(drainListen_, std::nullopt);
        loadAt(spec, rateFor(spec.sourceRate), drainStartIsStart_);
        if (listen) listenHead(listen->path, listen->seconds, listen->from, std::move(listen->done));
        if (endAt >= 0 && current_) current_->setEndAt(endAt);
        if (stayPaused) setPaused(true);
    });
}

AudioEngine::~AudioEngine() {
    { std::lock_guard<std::mutex> lk(alive_->m); alive_->engine = nullptr; }
    for (const auto& a : aheads_) a->stop = true;
    for (const auto& a : aheads_) a->worker.join();
    if (sinkVol_) g_signal_handlers_disconnect_by_data(sinkVol_, this);
    if (audibleReal_) g_signal_handlers_disconnect_by_data(audibleReal_, this);
    if (swapProbe_) gst_pad_remove_probe(swapPad_, swapProbe_);
    if (idleProbe_ && !idleFired_) gst_pad_remove_probe(swapPad_, idleProbe_);
    if (swapPad_) gst_object_unref(swapPad_);
    if (pendingSink_) {
        gst_element_set_state(pendingSink_, GST_STATE_NULL);
        gst_object_unref(pendingSink_);
    }
    holdDeviceReads(true);
    if (pipeline_) {
        gst_element_set_state(pipeline_, GST_STATE_NULL);
        cutDeck_ = {};
        videoCurrent_.reset();
        videoIncoming_.reset();
        videoPending_.reset();
        switchDeck_.reset();
        current_.reset();
        incoming_.reset();
        retiring_.clear();
        armed_.reset();
        for (GstElement* e : {audioQueue_, audibleSink_, audibleReal_, appsink_, mixCaps_, devicePin_, preampEl_, eq_, peq_,
                              xfeed_, pan_, vizVol_})
            if (e) gst_object_unref(e);
        if (GstBus* bus = gst_element_get_bus(pipeline_)) {
            gst_bus_set_sync_handler(bus, nullptr, nullptr, nullptr);
            gst_object_unref(bus);
        }
        gst_object_unref(pipeline_);
    }
}

void AudioEngine::buildPipeline() {
    GError* err = nullptr;
    const bool fakeSink = qEnvironmentVariableIsSet("MELO_FAKE_SINK");
    GstElementFactory* panFactory = gst_element_factory_find("audiopanorama");
    const QString panStage = panFactory ? QStringLiteral("audiopanorama name=pan method=simple ! ")
                                        : QString();
    if (panFactory) gst_object_unref(panFactory);
    else std::fprintf(stderr, "[%9.1f] [audio] audiopanorama unavailable — balance disabled\n", meloLogMs());
    const qint64 aqNs = fakeSink && qEnvironmentVariableIsSet("MELO_FAKE_SINK_LEAD_MS")
        ? qEnvironmentVariableIntValue("MELO_FAKE_SINK_LEAD_MS") * qint64(GST_MSECOND) : 40 * qint64(GST_MSECOND);
    const auto build = [this, &err, &panStage, aqNs](const QString& sink) {
        g_clear_error(&err);
        return gst_parse_launch(QStringLiteral(
            "audiomixer name=mix ! capsfilter name=mixcaps caps=\"audio/x-raw,rate=%3\" "
            "   ! volume name=preamp ! equalizer-10bands name=eq ! melopeq name=peq ! melocrossfeed name=xfeed ! %2tee name=t "
            "t. ! queue name=aq max-size-time=%4 max-size-buffers=0 max-size-bytes=0 "
            "   ! audioconvert name=outconv ! audioresample name=outres quality=%5 ! %1 "
            "t. ! queue leaky=downstream max-size-time=200000000 "
            "   ! audioconvert ! audioresample quality=0 ! volume name=vizvol ! appsink name=viz")
            .arg(sink, panStage).arg(outputRate_).arg(aqNs).arg(kResampleQuality).toUtf8().constData(), &err);
    };
    const auto sinkOpens = [](const char* factory) {
        GstElement* e = gst_element_factory_make(factory, nullptr);
        if (!e) return false;
        const bool ok = gst_element_set_state(e, GST_STATE_READY) != GST_STATE_CHANGE_FAILURE;
        gst_element_set_state(e, GST_STATE_NULL);
        gst_object_unref(e);
        return ok;
    };
    const bool platformUsable = fakeSink || sinkOpens(kPlatformSink);
    if (!fakeSink && !platformUsable)
        std::fprintf(stderr, "[%9.1f] [audio] %s will not open a device — falling back to autoaudiosink\n", meloLogMs(), kPlatformSink);

    const QString fakeCaps = qEnvironmentVariable("MELO_FAKE_SINK_CAPS");
    QString fakeSinkDesc = fakeCaps.isEmpty()
        ? QStringLiteral("volume name=fbvol ! fakesink name=fsink sync=true")
        : QStringLiteral("volume name=fbvol ! audioconvert name=fconv ! capsfilter name=fpin caps=\"%1\" ! fakesink name=fsink sync=true").arg(fakeCaps);
    if (qEnvironmentVariableIsSet("MELO_FAKE_SINK_FAILS")) fakeSinkDesc += QStringLiteral(" state-error=ready-to-paused");
    pipeline_ = (fakeSink || platformUsable)
        ? build(fakeSink ? fakeSinkDesc
                         : QStringLiteral("%1 name=asink sync=false buffer-time=%2 latency-time=%3")
                               .arg(QLatin1String(kPlatformSink)).arg(kSinkBufferUs).arg(kSinkLatencyUs))
        : nullptr;
    if (!pipeline_ && !fakeSink)
        pipeline_ = build("volume name=fbvol ! audioconvert name=fconv ! autoaudiosink name=autosink");
    defaultSink_ = fakeSink ? DefaultSink::Fake : platformUsable ? DefaultSink::Platform : DefaultSink::Auto;
    if (!pipeline_) {
        std::fprintf(stderr, "[%9.1f] [audio] pipeline build failed: %s\n", meloLogMs(), err ? err->message : "?");
        return;
    }
    mixer_    = gst_bin_get_by_name(GST_BIN(pipeline_), "mix");
    mixCaps_  = gst_bin_get_by_name(GST_BIN(pipeline_), "mixcaps");
    devicePin_ = gst_bin_get_by_name(GST_BIN(pipeline_), "fpin");
    if (GstPad* mixSrc = gst_element_get_static_pad(mixer_, "src")) {
        gst_pad_add_probe(mixSrc, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
                if (!ev || GST_EVENT_TYPE(ev) != GST_EVENT_EOS) return GST_PAD_PROBE_OK;
                static_cast<AudioEngine*>(self)->mixerEnded_.store(true);
                return GST_PAD_PROBE_DROP;
            }, this, nullptr);
        gst_pad_add_probe(mixSrc, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                auto* e = static_cast<AudioEngine*>(self);
                GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
                const GstClockTime pts = GST_BUFFER_PTS(buf);
                if (GST_CLOCK_TIME_IS_VALID(pts) && GST_BUFFER_DURATION_IS_VALID(buf))
                    e->mixOutEnd_.store(pts + GST_BUFFER_DURATION(buf), std::memory_order_relaxed);
                guint64 none = GST_CLOCK_TIME_NONE;
                if (e->tailCut_ && GST_CLOCK_TIME_IS_VALID(pts) && !e->tailCutSkip_.exchange(false))
                    e->tailCutFrom_.compare_exchange_strong(none, pts);
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_object_unref(mixSrc);
    }
    preampEl_ = gst_bin_get_by_name(GST_BIN(pipeline_), "preamp");
    eq_       = gst_bin_get_by_name(GST_BIN(pipeline_), "eq");
    peq_      = gst_bin_get_by_name(GST_BIN(pipeline_), "peq");
    xfeed_    = gst_bin_get_by_name(GST_BIN(pipeline_), "xfeed");
    pan_      = gst_bin_get_by_name(GST_BIN(pipeline_), "pan");
    vizVol_   = gst_bin_get_by_name(GST_BIN(pipeline_), "vizvol");
    if (pan_) setBalance(balance_);
    if (preampEl_) setPreamp(preampDb_);
    for (int i = 0; i < 10; ++i) setEqBand(i, eqBands_[i]);
    setParametric(parametric_, parametricOn_);
    setCrossfeed(crossfeed_);
    for (const char* name : {"outconv", "fconv"}) {
        GstElement* conv = gst_bin_get_by_name(GST_BIN(pipeline_), name);
        watchDither(conv);
        if (conv) gst_object_unref(conv);
    }
    sinkVol_ = gst_bin_get_by_name(GST_BIN(pipeline_), "asink");
    if (sinkVol_) tunePlatformSink(sinkVol_);
#ifdef MELO_PIPEWIRE_VOLUME
    if (sinkVol_ && factoryOf(sinkVol_) == "pulsesink" && !pwVolume_)
        pwVolume_ = new PipeWireVolume(kOutputTag, this);
#endif
    if (!sinkVol_) sinkVol_ = gst_bin_get_by_name(GST_BIN(pipeline_), "fbvol");
    connectVolumeNotify();
    std::fprintf(stderr, "[%9.1f] [audio] volume applies at: %s\n", meloLogMs(),
                 sinkVol_ ? GST_OBJECT_NAME(sinkVol_) : "NONE (fakesink test build)");
    appsink_ = gst_bin_get_by_name(GST_BIN(pipeline_), "viz");
    audioQueue_ = gst_bin_get_by_name(GST_BIN(pipeline_), "aq");
    audibleSink_ = gst_bin_get_by_name(GST_BIN(pipeline_), "asink");
    if (!audibleSink_) audibleSink_ = gst_bin_get_by_name(GST_BIN(pipeline_), "fsink");
    if (!audibleSink_) audibleSink_ = gst_bin_get_by_name(GST_BIN(pipeline_), "autosink");
    audibleReal_ = audibleSink_ ? GST_ELEMENT(gst_object_ref(audibleSink_)) : nullptr;
    watchSink();

    GstCaps* caps = gst_caps_from_string(
        "audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved");
    gst_app_sink_set_caps(GST_APP_SINK(appsink_), caps);
    gst_caps_unref(caps);
    g_object_set(appsink_, "sync", FALSE, "async", FALSE, "max-buffers", 10, "drop", TRUE, nullptr);

    GstAppSinkCallbacks cbs = {};
    cbs.new_preroll = [](GstAppSink* s, gpointer) -> GstFlowReturn {
        GstSample* smp = gst_app_sink_pull_preroll(s);
        if (smp) gst_sample_unref(smp);
        return GST_FLOW_OK;
    };
    cbs.new_sample = &AudioEngine::onNewSample;
    gst_app_sink_set_callbacks(GST_APP_SINK(appsink_), &cbs, this, nullptr);

    GstBus* bus = gst_element_get_bus(pipeline_);
    gst_bus_set_sync_handler(bus, [](GstBus*, GstMessage* msg, gpointer user) -> GstBusSyncReply {
        constexpr int kHandled = GST_MESSAGE_ERROR | GST_MESSAGE_WARNING | GST_MESSAGE_REQUEST_STATE
                               | GST_MESSAGE_CLOCK_LOST | GST_MESSAGE_STATE_CHANGED;
        if (GST_MESSAGE_TYPE(msg) & kHandled) {
            auto* self = static_cast<AudioEngine*>(user);
            std::shared_ptr<GstMessage> m(gst_message_ref(msg), gst_message_unref);
            QMetaObject::invokeMethod(self, [self, m] { self->onBusMessage(m.get()); }, Qt::QueuedConnection);
        }
        return GST_BUS_DROP;
    }, this, nullptr);
    gst_object_unref(bus);
}

void AudioEngine::connectVolumeNotify() {
    if (!sinkVol_) return;
    const auto notify = +[](GObject* obj, GParamSpec*, gpointer self) {
        auto* e = static_cast<AudioEngine*>(self);
        if (QThread::currentThread() == e->thread()) return;
        gdouble gain = 1.0;
        g_object_get(obj, "volume", &gain, nullptr);
        QMetaObject::invokeMethod(e, [e, gain] { e->onOutsideVolume(gain); }, Qt::QueuedConnection);
    };
    g_signal_connect(sinkVol_, "notify::volume", G_CALLBACK(notify), this);
}

void AudioEngine::watchSink() {
    sinkInNs_ = -1;
    if (hasProperty(audibleReal_, "current-device") && !server().present)
        g_signal_connect(audibleReal_, "notify::current-device", G_CALLBACK(+[](GObject* obj, GParamSpec*, gpointer self) {
            static_cast<AudioEngine*>(self)->readDevice(GST_ELEMENT(obj));
        }), this);
    if (GstPad* in = audibleReal_ ? gst_element_get_static_pad(audibleReal_, "sink") : nullptr) {
        gst_pad_add_probe(in, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
                if (!ev || GST_EVENT_TYPE(ev) != GST_EVENT_CAPS) return GST_PAD_PROBE_OK;
                GstCaps* caps = nullptr;
                gst_event_parse_caps(ev, &caps);
                GstAudioInfo ai;
                const bool known = caps && gst_audio_info_from_caps(&ai, caps);
                auto* e = static_cast<AudioEngine*>(self);
                e->deviceDepth_ = known && GST_AUDIO_INFO_IS_INTEGER(&ai) ? GST_AUDIO_INFO_DEPTH(&ai) : 0;
                e->deviceRate_ = known ? GST_AUDIO_INFO_RATE(&ai) : 0;
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_object_unref(in);
    }
    if (GstPad* in = audibleSink_ ? gst_element_get_static_pad(audibleSink_, "sink") : nullptr) {
        gst_pad_add_probe(in, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad* pad, GstPadProbeInfo* info, gpointer self) {
                auto* e = static_cast<AudioEngine*>(self);
                GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
                if (GST_BUFFER_PTS_IS_VALID(buf) && GST_BUFFER_DURATION_IS_VALID(buf)) {
                    e->sinkInDur_.store(GST_BUFFER_DURATION(buf), std::memory_order_relaxed);
                    e->sinkInEnd_.store(GST_BUFFER_PTS(buf) + GST_BUFFER_DURATION(buf), std::memory_order_relaxed);
                    e->sinkInMs_.store(meloLogMs(), std::memory_order_relaxed);
                }
                GstEvent* ev = GST_BUFFER_PTS_IS_VALID(buf) ? gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0) : nullptr;
                if (!ev) return GST_PAD_PROBE_OK;
                const GstSegment* seg = nullptr;
                gst_event_parse_segment(ev, &seg);
                const guint64 rt = seg->format == GST_FORMAT_TIME
                    ? gst_segment_to_running_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
                if (GST_CLOCK_TIME_IS_VALID(rt)) static_cast<AudioEngine*>(self)->sinkInNs_.store(int64_t(rt), std::memory_order_relaxed);
                gst_event_unref(ev);
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_pad_add_probe(in, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                auto* e = static_cast<AudioEngine*>(self);
                if (!e->tailCut_) return GST_PAD_PROBE_OK;
                const GstClockTime pts = GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
                const guint64 from = e->tailCutFrom_;
                e->clearSinkBuffer();
                if (from == GST_CLOCK_TIME_NONE || !GST_CLOCK_TIME_IS_VALID(pts) || pts < from)
                    return GST_PAD_PROBE_DROP;
                e->tailCut_ = false;
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_object_unref(in);
    }
}

static GstElement* realSink(GstElement* sink) {
    if (!sink) return nullptr;
    if (!GST_IS_BIN(sink)) return GST_ELEMENT(gst_object_ref(sink));
    GstElement* found = nullptr;
    GstIterator* it = gst_bin_iterate_sinks(GST_BIN(sink));
    GValue v = G_VALUE_INIT;
    if (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
        found = GST_ELEMENT(gst_object_ref(g_value_get_object(&v)));
        g_value_unset(&v);
    }
    gst_iterator_free(it);
    return found ? found : GST_ELEMENT(gst_object_ref(sink));
}

static std::string factoryOf(GstElement* e) {
    GstElementFactory* f = e ? gst_element_get_factory(e) : nullptr;
    return f ? gst_plugin_feature_get_name(GST_PLUGIN_FEATURE(f)) : (e ? GST_OBJECT_NAME(e) : "none");
}

static void tunePlatformSink(GstElement* e) {
    if (factoryOf(e) != kPlatformSink) return;
    g_object_set(e, "sync", FALSE, "buffer-time", kSinkBufferUs, "latency-time", kSinkLatencyUs, nullptr);
#ifdef MELO_PIPEWIRE_VOLUME
    GstStructure* props = gst_structure_new("props", PipeWireVolume::kTagKey, G_TYPE_STRING, kOutputTag, nullptr);
    g_object_set(e, "stream-properties", props, nullptr);
    gst_structure_free(props);
#endif
}

void AudioEngine::logSink() {
    GstElement* real = realSink(audibleSink_);
    if (!real) return;
    std::string line = factoryOf(real);
    if (GstPad* pad = gst_element_get_static_pad(real, "sink")) {
        if (GstCaps* caps = gst_pad_query_caps(pad, nullptr)) {
            gchar* str = gst_caps_to_string(caps);
            line += ", caps ";
            line += str;
            g_free(str);
            gst_caps_unref(caps);
        }
        gst_object_unref(pad);
    }
    gst_object_unref(real);
    if (line == sinkLogged_) return;
    sinkLogged_ = line;
    std::fprintf(stderr, "[%9.1f] [audio] sink: %.600s\n", meloLogMs(), line.c_str());
}

bool AudioEngine::fromSink(GstObject* src) const {
    return src && audibleSink_ && (src == GST_OBJECT(audibleSink_)
                                   || gst_object_has_as_ancestor(src, GST_OBJECT(audibleSink_)));
}

void AudioEngine::swapSink() {
    swapSinkPending_ = false;
    if (!audibleSink_) return;
    GstPad* in = gst_element_get_static_pad(audibleSink_, "sink");
    GstPad* up = in ? gst_pad_get_peer(in) : nullptr;
    GstElement* upstream = up ? gst_pad_get_parent_element(up) : nullptr;
    if (up) gst_object_unref(up);
    if (in) gst_object_unref(in);
    if (!upstream) return;
    QStringList candidates = qEnvironmentVariable("MELO_SINK_FALLBACKS").split(',', Qt::SkipEmptyParts);
    if (candidates.isEmpty())
#ifdef Q_OS_WIN
        candidates = {QStringLiteral("wasapi2sink"), QStringLiteral("wasapisink"), QStringLiteral("directsoundsink")};
#else
        candidates = {QStringLiteral("pulsesink"), QStringLiteral("alsasink")};
#endif
    GstElement* next = nullptr;
    for (const QString& name : candidates) {
        const QByteArray f = name.toUtf8();
        if (failedSinks_.contains(f)) continue;
        GstElement* e = gst_element_factory_make(f.constData(), nullptr);
        if (!e) continue;
        if (gst_element_set_state(e, GST_STATE_READY) == GST_STATE_CHANGE_FAILURE) {
            failedSinks_.insert(f);
            std::fprintf(stderr, "[%9.1f] [audio] sink failed to start: %s will not open a device\n",
                         meloLogMs(), f.constData());
            gst_element_set_state(e, GST_STATE_NULL);
            gst_object_unref(e);
            continue;
        }
        gst_element_set_state(e, GST_STATE_NULL);
        tunePlatformSink(e);
        next = GST_ELEMENT(gst_object_ref_sink(e));
        break;
    }
    if (!next) {
        std::fprintf(stderr, "[%9.1f] [audio] no other sink to try\n", meloLogMs());
        gst_object_unref(upstream);
        return;
    }
    std::fprintf(stderr, "[%9.1f] [audio] sink: trying %s\n", meloLogMs(), factoryOf(next).c_str());
    installSink(upstream, next);
    gst_object_unref(upstream);
}

void AudioEngine::installSink(GstElement* upstream, GstElement* next) {
    const bool hadVolume = sinkVol_ && (sinkVol_ == audibleReal_
        || gst_object_has_as_ancestor(GST_OBJECT(sinkVol_), GST_OBJECT(audibleSink_)));
    gst_element_unlink(upstream, audibleSink_);
    holdDeviceReads(true);
    gst_element_set_state(audibleSink_, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(pipeline_), audibleSink_);
    if (hadVolume) {
        softRamp_.reset();
        g_signal_handlers_disconnect_by_data(sinkVol_, this);
        gst_object_unref(sinkVol_);
        sinkVol_ = nullptr;
    }
    gst_object_unref(audibleSink_);
    audibleSink_ = next;
    if (audibleReal_) {
        g_signal_handlers_disconnect_by_data(audibleReal_, this);
        gst_object_unref(audibleReal_);
    }
    audibleReal_ = realSink(next);
    lead_.reset();
    leadLoggedMs_ = -1;
    gst_bin_add(GST_BIN(pipeline_), next);
    if (!gst_element_link(upstream, next))
        std::fprintf(stderr, "[%9.1f] [audio] %s would not link to the output branch\n", meloLogMs(),
                     factoryOf(next).c_str());
    GstElement* soft = hadVolume && GST_IS_BIN(next) ? gst_bin_get_by_name(GST_BIN(next), "exvol") : nullptr;
    if (soft) {
        g_object_set(soft, "volume", masterGain_, nullptr);
        sinkVol_ = soft;
        softRamp_ = std::make_unique<VolumeRamp>(soft, 20);
    } else if (hadVolume && audibleReal_ && GST_IS_STREAM_VOLUME(audibleReal_)) {
        sinkVol_ = GST_ELEMENT(gst_object_ref(audibleReal_));
        connectVolumeNotify();
    }
    setMasterVolume(masterVolume());
    sinkRates_.clear();
    fallbackRate_ = 0;
    fixedRate_ = -1;
    {
        std::lock_guard<std::mutex> l(deviceMutex_);
        ++deviceGen_;
        device_.clear();
    }
    deviceStale_ = true;
    sinkLogged_.clear();
    sinkStarted_ = false;
    watchSink();
    holdDeviceReads(false);
}

GstElement* AudioEngine::makeDefaultSink() const {
    GstElement* e = nullptr;
    switch (defaultSink_) {
    case DefaultSink::Fake:
        e = gst_element_factory_make("fakesink", nullptr);
        if (e) g_object_set(e, "sync", TRUE, nullptr);
        break;
    case DefaultSink::Platform:
        e = gst_element_factory_make(kPlatformSink, nullptr);
        tunePlatformSink(e);
        break;
    case DefaultSink::Auto:
        e = gst_element_factory_make("autoaudiosink", nullptr);
        break;
    }
    return e;
}

static bool hasProperty(GstElement* e, const char* name) {
    return e && g_object_class_find_property(G_OBJECT_GET_CLASS(e), name);
}

GstElement* AudioEngine::makeOutputSink(GstElement* device) const {
    if (device && defaultSink_ != DefaultSink::Fake) return device;
    if (device) gst_object_unref(gst_object_ref_sink(device));
    return makeDefaultSink();
}

static void setSinkAsync(GstElement* sink, bool on) {
    GstElement* real = realSink(sink);
    if (hasProperty(real, "async")) g_object_set(real, "async", on ? TRUE : FALSE, nullptr);
    if (real) gst_object_unref(real);
}

bool AudioEngine::useOutput(GstElement* sink) {
    GstElement* next = sink ? GST_ELEMENT(gst_object_ref_sink(sink)) : nullptr;
    if (!pipeline_ || !audibleSink_) {
        if (next) gst_object_unref(next);
        return false;
    }
    if (!next) {
        GstElement* d = makeDefaultSink();
        if (!d) return false;
        next = GST_ELEMENT(gst_object_ref_sink(d));
    }
    tunePlatformSink(next);
    if (sink && hasProperty(next, "continue-on-error")) g_object_set(next, "continue-on-error", TRUE, nullptr);
    const bool exclusive = exclusive_ && hasProperty(next, "exclusive");
    if (hasProperty(next, "exclusive")) g_object_set(next, "exclusive", exclusive ? TRUE : FALSE, nullptr);
    const std::string factory = factoryOf(next);
    {
        GstElement* bin = gst_bin_new(nullptr);
        GstElement* conv = gst_element_factory_make("audioconvert", "swapconv");
        GstElement* res = gst_element_factory_make("audioresample", "swapres");
        g_object_set(res, "quality", kResampleQuality, nullptr);
        watchDither(conv);
        gst_bin_add_many(GST_BIN(bin), conv, res, next, nullptr);
        gst_object_unref(next);
        gst_element_link_many(conv, res, next, nullptr);
        GstElement* head = conv;
        if (exclusive) {
            GstElement* vol = gst_element_factory_make("volume", "exvol");
            gst_bin_add(GST_BIN(bin), vol);
            gst_element_link(vol, conv);
            head = vol;
        }
        GstPad* in = gst_element_get_static_pad(head, "sink");
        gst_element_add_pad(bin, gst_ghost_pad_new("sink", in));
        gst_object_unref(in);
        next = GST_ELEMENT(gst_object_ref_sink(bin));
    }
    if (gst_element_set_state(next, GST_STATE_READY) == GST_STATE_CHANGE_FAILURE) {
        std::fprintf(stderr, "[%9.1f] [audio] %s will not open its device\n", meloLogMs(), factory.c_str());
        gst_element_set_state(next, GST_STATE_NULL);
        gst_object_unref(next);
        return false;
    }
    setSinkAsync(next, false);
    if (pendingSink_) {
        gst_element_set_state(pendingSink_, GST_STATE_NULL);
        gst_object_unref(pendingSink_);
    }
    pendingSink_ = next;
    if (!swapProbe_) {
        GstPad* in = gst_element_get_static_pad(audibleSink_, "sink");
        swapPad_ = in ? gst_pad_get_peer(in) : nullptr;
        if (in) gst_object_unref(in);
        if (!swapPad_) {
            pendingSink_ = nullptr;
            gst_element_set_state(next, GST_STATE_NULL);
            gst_object_unref(next);
            return false;
        }
        swapReady_ = false;
        idleFired_ = false;
        swapProbe_ = gst_pad_add_probe(swapPad_, GST_PAD_PROBE_TYPE_BLOCK_DOWNSTREAM,
            [](GstPad*, GstPadProbeInfo*, gpointer self) {
                markSwapReady(static_cast<AudioEngine*>(self));
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        idleProbe_ = gst_pad_add_probe(swapPad_, GST_PAD_PROBE_TYPE_IDLE,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_IDLE)) return GST_PAD_PROBE_PASS;
                auto* e = static_cast<AudioEngine*>(self);
                e->idleFired_ = true;
                markSwapReady(e);
                return GST_PAD_PROBE_REMOVE;
            }, this, nullptr);
    }
    if (swapReady_) finishOutputSwap();
    return true;
}

bool AudioEngine::exclusive() const {
    const char* key = hasProperty(audibleReal_, "exclusive-active") ? "exclusive-active" : "exclusive";
    if (!hasProperty(audibleReal_, key)) return false;
    gboolean on = FALSE;
    g_object_get(audibleReal_, key, &on, nullptr);
    return on;
}

void AudioEngine::setExclusive(bool on) {
    exclusive_ = on;
    GstElement* from = pendingSink_ ? realSink(pendingSink_)
                                    : audibleReal_ ? GST_ELEMENT(gst_object_ref(audibleReal_)) : nullptr;
    gboolean now = FALSE;
    if (hasProperty(from, "exclusive")) g_object_get(from, "exclusive", &now, nullptr);
    GstElementFactory* f = hasProperty(from, "exclusive") && bool(now) != on ? gst_element_get_factory(from) : nullptr;
    GstElement* fresh = f ? gst_element_factory_create(f, nullptr) : nullptr;
    if (GParamSpec* ps = fresh ? g_object_class_find_property(G_OBJECT_GET_CLASS(from), "device") : nullptr) {
        GValue id = G_VALUE_INIT;
        g_value_init(&id, ps->value_type);
        g_object_get_property(G_OBJECT(from), "device", &id);
        g_object_set_property(G_OBJECT(fresh), "device", &id);
        g_value_unset(&id);
    }
    if (from) gst_object_unref(from);
    if (!fresh) return;
    std::fprintf(stderr, "[%9.1f] [audio] %s reopens %s\n", meloLogMs(), factoryOf(fresh).c_str(),
                 on ? "exclusive" : "shared");
    useOutput(fresh);
}

void AudioEngine::markSwapReady(AudioEngine* e) {
    if (e->swapReady_.exchange(true)) return;
    if (QThread::currentThread() != e->thread())
        QMetaObject::invokeMethod(e, [e] { e->finishOutputSwap(); }, Qt::QueuedConnection);
}

void AudioEngine::finishOutputSwap() {
    if (!swapProbe_ || !swapReady_) return;
    GstElement* next = pendingSink_;
    pendingSink_ = nullptr;
    bool newClock = false;
    if (next) {
        GstClock* pipeClock = gst_element_get_clock(pipeline_);
        GstClock* sinkClock = gst_element_provide_clock(audibleSink_);
        newClock = pipeClock && pipeClock == sinkClock;
        if (pipeClock) gst_object_unref(pipeClock);
        if (sinkClock) gst_object_unref(sinkClock);
        GstElement* upstream = gst_pad_get_parent_element(swapPad_);
        installSink(upstream, next);
        if (upstream) gst_object_unref(upstream);
        gst_element_sync_state_with_parent(next);
        setSinkAsync(next, true);
        logSink();
        gst_pad_send_event(swapPad_, gst_event_new_reconfigure());
    }
    if (!idleFired_) gst_pad_remove_probe(swapPad_, idleProbe_);
    idleProbe_ = 0;
    gst_pad_remove_probe(swapPad_, swapProbe_);
    swapProbe_ = 0;
    swapReady_ = false;
    gst_object_unref(swapPad_);
    swapPad_ = nullptr;
    noteOutputChange();
    if (newClock && !paused_) {
        GstState st = GST_STATE_NULL;
        gst_element_get_state(pipeline_, &st, nullptr, 0);
        if (st == GST_STATE_PLAYING) {
            gst_element_set_state(pipeline_, GST_STATE_PAUSED);
            gst_element_set_state(pipeline_, GST_STATE_PLAYING);
        }
    }
}

void AudioEngine::onBusMessage(GstMessage* msg) {
    const char* from = GST_OBJECT_NAME(msg->src);
    switch (GST_MESSAGE_TYPE(msg)) {
    case GST_MESSAGE_ERROR: {
        GError* e = nullptr; gchar* dbg = nullptr;
        gst_message_parse_error(msg, &e, &dbg);
        std::fprintf(stderr, "[%9.1f] [bus] ERROR from %s: %s | %s\n", meloLogMs(),
                     from, e->message, dbg ? dbg : "");
        handleBusError(msg->src, QString::fromUtf8(e->message));
        g_error_free(e); g_free(dbg);
        break;
    }
    case GST_MESSAGE_WARNING: {
        GError* e = nullptr; gchar* dbg = nullptr;
        gst_message_parse_warning(msg, &e, &dbg);
        std::fprintf(stderr, "[%9.1f] [bus] warning from %s: %s | %s\n", meloLogMs(),
                     from, e->message, dbg ? dbg : "");
        g_error_free(e); g_free(dbg);
        break;
    }
    case GST_MESSAGE_REQUEST_STATE: {
        GstState s = GST_STATE_VOID_PENDING;
        gst_message_parse_request_state(msg, &s);
        std::fprintf(stderr, "[%9.1f] [bus] %s asks for %s\n", meloLogMs(),
                     from, gst_element_state_get_name(s));
        break;
    }
    case GST_MESSAGE_CLOCK_LOST:
        std::fprintf(stderr, "[%9.1f] [bus] clock lost from %s\n", meloLogMs(), from);
        break;
    case GST_MESSAGE_STATE_CHANGED: {
        if (GST_ELEMENT_CAST(msg->src) != pipeline_ && GST_ELEMENT_CAST(msg->src) != audibleSink_)
            break;
        GstState was = GST_STATE_VOID_PENDING, now = GST_STATE_VOID_PENDING,
                 pending = GST_STATE_VOID_PENDING;
        gst_message_parse_state_changed(msg, &was, &now, &pending);
        if (GST_ELEMENT_CAST(msg->src) == audibleSink_) {
            if (was == GST_STATE_NULL && now == GST_STATE_READY) { resolveAudibleReal(); logSink(); }
            if (now >= GST_STATE_PAUSED) sinkStarted_ = true;
        }
        if (GST_ELEMENT_CAST(msg->src) == pipeline_ && armWaiting_ && now >= GST_STATE_PAUSED
            && pending == GST_STATE_VOID_PENDING) {
            GstState cur = GST_STATE_NULL, next = GST_STATE_VOID_PENDING;
            gst_element_get_state(pipeline_, &cur, &next, 0);
            if (next == GST_STATE_VOID_PENDING && current_ && !currentEnded_) {
                const DeckSpec spec = *std::exchange(armWaiting_, std::nullopt);
                buildArmed(spec);
            }
        }
        std::fprintf(stderr, "[%9.1f] [bus] %s %s -> %s%s%s\n", meloLogMs(), from,
                     gst_element_state_get_name(was), gst_element_state_get_name(now),
                     pending != GST_STATE_VOID_PENDING ? ", pending " : "",
                     pending != GST_STATE_VOID_PENDING ? gst_element_state_get_name(pending) : "");
        break;
    }
    default:
        break;
    }
}

void AudioEngine::handleBusError(GstObject* src, const QString& message) {
    settleJoin();
    if (fromSink(src) && !sinkStarted_ && !swapSinkPending_) {
        GstElement* real = realSink(audibleSink_);
        const std::string f = factoryOf(real);
        if (real) gst_object_unref(real);
        std::fprintf(stderr, "[%9.1f] [audio] sink failed to start: %s: %s\n", meloLogMs(), f.c_str(),
                     message.toUtf8().constData());
        failedSinks_.insert(QByteArray::fromStdString(f));
        swapSinkPending_ = true;
    }
    for (SourceDeck* d : {current_.get(), incoming_.get()})
        if (d && d->ownsVideoElement(src)) {
            std::fprintf(stderr, "[%9.1f] [video] %s's picture failed; the audio plays on\n", meloLogMs(),
                         GST_OBJECT_NAME(d->bin()));
            d->setMuxedVideoShown(false);
            emit videoChanged();
            return;
        }
    const auto inDeck = [src](const SourceDeck* d) {
        return d && d->bin() && (GST_OBJECT(d->bin()) == src
                                 || gst_object_has_as_ancestor(src, GST_OBJECT(d->bin())));
    };
    if (inDeck(armed_.get())) {
        std::fprintf(stderr, "[%9.1f] [bus] error is the armed deck's (%s): dropping it\n", meloLogMs(),
                     GST_OBJECT_NAME(armed_->bin()));
        disarmNext();
        return;
    }
    if (inDeck(switchDeck_.get())) {
        std::fprintf(stderr, "[%9.1f] [bus] error is the new copy's deck (%s): the playing copy plays on\n", meloLogMs(),
                     GST_OBJECT_NAME(switchDeck_->bin()));
        failSwitch(message);
        return;
    }
    if (!messageIsFromCurrentDeck(src)) {
        if (inDeck(incoming_.get())) {
            std::fprintf(stderr, "[%9.1f] [bus] error is the incoming deck's (%s): dropping it\n",
                         meloLogMs(), GST_OBJECT_NAME(incoming_->bin()));
            errorAt_ = incoming_.get() == replacing_ ? pendingIncomingSeek_ : incoming_->positionSeconds();
            dropIncoming();
            QMetaObject::invokeMethod(this, [this, message] { emit pipelineError(message); },
                                      Qt::QueuedConnection);
            return;
        }
        for (auto it = retiring_.begin(); it != retiring_.end(); ++it) {
            if (!inDeck(it->get())) continue;
            std::fprintf(stderr, "[%9.1f] [bus] error is a retiring deck's (%s): dropping it\n",
                         meloLogMs(), GST_OBJECT_NAME((*it)->bin()));
            retiring_.erase(it);
            return;
        }
        std::fprintf(stderr, "[%9.1f] [bus] error from a deck already gone: ignored\n", meloLogMs());
        return;
    }
    QMetaObject::invokeMethod(this, [this, message] {
        pipelineErrored_ = true;
        emit pipelineError(message);
    }, Qt::QueuedConnection);
}

void AudioEngine::dropIncoming() {
    if (incoming_.get() == replacing_) replacing_ = nullptr;
    switchedIn_ = nullptr;
    fadeTimer_.stop();
    fadeFrozen_ = false;
    pendingIncomingSeek_ = -1;
    incoming_.reset();
    incomingTrack_.clear();
    if (current_) current_->setVolume(1.0);
    formatOwner_ = current_.get();
    if (current_) noteSource(current_.get());
    followNeutral();
    if (videoIncoming_) { videoIncoming_.reset(); emit videoChanged(); }
}

bool AudioEngine::messageIsFromCurrentDeck(GstObject* src) const {
    if (!src) return true;
    if (GST_ELEMENT_CAST(src) == pipeline_) return true;
    if (!gst_object_has_as_ancestor(src, GST_OBJECT(pipeline_))) return false;
    const auto inDeck = [src](const SourceDeck* d) {
        return d && d->bin() && (GST_OBJECT(d->bin()) == src
                                 || gst_object_has_as_ancestor(src, GST_OBJECT(d->bin())));
    };
    if (inDeck(current_.get())) return true;
    if (inDeck(incoming_.get()) || inDeck(armed_.get()) || inDeck(switchDeck_.get())) return false;
    for (const auto& r : retiring_) if (inDeck(r.get())) return false;
    return true;
}

std::unique_ptr<SourceDeck> AudioEngine::makeDeck(const QString& pathOrUri, bool deferLink, const QString& trackId,
                                                  const QString& copy) {
    QString uri = pathOrUri;
    if (!uri.contains("://")) uri = QUrl::fromLocalFile(pathOrUri).toString();
    auto deck = std::make_unique<SourceDeck>(pipeline_, mixer_, uri.toStdString(), outputRate_, deferLink);
    deck->setOwner(trackId.toStdString(), copy.toStdString());
    if (liveUrls_.contains(pathOrUri)) deck->skipMeter();
    if (muxedUrls_.contains(pathOrUri)) {
        deck->enableMuxedVideo(videoPlanar_ ? VideoDeck::Output::Planar : VideoDeck::Output::Rgba, videoWanted_);
        deck->muxedVideo()->onFirstFrame([this] {
            QMetaObject::invokeMethod(this, [this] { emit videoChanged(); }, Qt::QueuedConnection);
        });
    }

    if (!deferLink) {
        GstState st = GST_STATE_NULL;
        gst_element_get_state(pipeline_, &st, nullptr, 0);
        if (st == GST_STATE_PLAYING || st == GST_STATE_PAUSED)
            deck->setStartOffset(deck->mixerTimelineNow());
    }

    SourceDeck* raw = deck.get();
    deck->onFormat([this, raw](bool format) {
        if (format) noteSource(raw);
        pathFromStream(format);
    });
    const int serial = deck->serial();
    const auto is = [serial](const std::unique_ptr<SourceDeck>& d) { return d && d->serial() == serial; };
    deck->onReseekNeeded([this, is] {
        QMetaObject::invokeMethod(this, [this, is] {
            if (is(current_)) current_->continuePendingSeek();
            else if (is(incoming_)) incoming_->continuePendingSeek();
        }, Qt::QueuedConnection);
    });
    deck->onEos([this, raw, is] {
        const bool joinedNow = joinOnEos(raw);
        const std::optional<SourceDeck::Loudness> loud = raw->takeLoudness();
        const QString track = QString::fromStdString(raw->owner()), copy = QString::fromStdString(raw->copy());
        QMetaObject::invokeMethod(this, [this, is, joinedNow, loud, track, copy] {
            if (loud) emit loudnessMeasured(track, loud->lufs, loud->peak, copy, loud->seconds, loud->whole);
            if (joinedNow) settleJoin();
            if (incoming_) {
                if (is(incoming_)) { currentEnded_ = true; emit trackEnded(); }
                return;
            }
            if (!is(current_)) return;
            if (armedAfter_ == current_.get() || armWaiting_) {
                std::fprintf(stderr, "[%9.1f] [audio] the armed track did not join; dropped\n", meloLogMs());
                disarmNext();
            }
            currentEnded_ = true;
            emit trackEnded();
        }, Qt::QueuedConnection);
    });
    return deck;
}

int AudioEngine::rateFor(int sourceRate) const {
    const int want = targetRate_ ? targetRate_ : sourceRate;
    if (want <= 0) return outputRate_;
    return sinkTakesRate(want) ? want : fallbackRate();
}

ServerReading AudioEngine::server() const {
    if (serverOf_) return serverOf_();
#ifdef MELO_PIPEWIRE_VOLUME
    if (pwVolume_ && factoryOf(audibleReal_) == "pulsesink") return pwVolume_->reading();
#endif
    return {};
}

bool AudioEngine::rateMayChange() const {
    if (targetRate_) return rateFor(0) != outputRate_;
    const ServerReading s = server();
    std::vector<int> rates = s.allowedRates;
    if (rates.empty() && s.present && s.graphRate) rates = {s.graphRate};
    if (!rates.empty())
        return !std::all_of(rates.cbegin(), rates.cend(), [this](int r) { return r == outputRate_; })
            || fallbackRate() != outputRate_;
    if (s.present) return true;
    return fixedSinkRate() != outputRate_;
}

int AudioEngine::fixedSinkRate() const {
    if (fixedRate_ >= 0) return fixedRate_;
    GstElement* e = devicePin_ ? devicePin_ : audibleReal_;
    GstPad* pad = e ? gst_element_get_static_pad(e, "sink") : nullptr;
    GstCaps* caps = pad ? gst_pad_query_caps(pad, nullptr) : nullptr;
    int rate = 0;
    if (caps && !gst_caps_is_empty(caps) && !gst_caps_is_any(caps)) {
        for (guint i = 0; i < gst_caps_get_size(caps); ++i) {
            int r = 0;
            const GstStructure* st = gst_caps_get_structure(caps, i);
            if (!gst_structure_get_int(st, "rate", &r) || (rate && r != rate)) { rate = 0; break; }
            rate = r;
        }
    }
    if (caps) gst_caps_unref(caps);
    if (pad) gst_object_unref(pad);
    if (audibleReal_ && GST_STATE(audibleReal_) >= GST_STATE_READY) fixedRate_ = rate;
    return rate;
}

int AudioEngine::fallbackRate() const {
    if (const int rate = server().fallbackRate()) return rate;
    if (fallbackRate_) return fallbackRate_;
    GstElement* e = devicePin_ ? devicePin_ : audibleReal_;
    GstPad* pad = e ? gst_element_get_static_pad(e, "sink") : nullptr;
    GstCaps* caps = pad ? gst_pad_query_caps(pad, nullptr) : nullptr;
    int rate = 0;
    if (caps && !gst_caps_is_empty(caps) && !gst_caps_is_any(caps)) {
        GstStructure* st = gst_structure_copy(gst_caps_get_structure(caps, 0));
        gst_structure_fixate_field_nearest_int(st, "rate", 48000);
        gst_structure_get_int(st, "rate", &rate);
        gst_structure_free(st);
    }
    if (caps) gst_caps_unref(caps);
    if (pad) gst_object_unref(pad);
    if (rate <= 0) return 48000;
    if (audibleReal_ && GST_STATE(audibleReal_) >= GST_STATE_READY) fallbackRate_ = rate;
    return rate;
}

bool AudioEngine::sinkTakesRate(int rate) const {
    if (server().takes(rate) == 0) return false;
    if (const auto it = sinkRates_.constFind(rate); it != sinkRates_.cend()) return *it;
    GstCaps* filter = gst_caps_new_simple("audio/x-raw", "rate", G_TYPE_INT, rate, nullptr);
    const auto takes = [filter](GstElement* e) {
        GstPad* pad = e ? gst_element_get_static_pad(e, "sink") : nullptr;
        GstCaps* caps = pad ? gst_pad_query_caps(pad, filter) : nullptr;
        const bool yes = caps && !gst_caps_is_empty(caps);
        if (caps) gst_caps_unref(caps);
        if (pad) gst_object_unref(pad);
        return yes;
    };
    const bool yes = (!devicePin_ || takes(devicePin_)) && takes(audibleReal_);
    gst_caps_unref(filter);
    if (audibleReal_ && GST_STATE(audibleReal_) >= GST_STATE_READY) sinkRates_.insert(rate, yes);
    return yes;
}

bool AudioEngine::tailDrained() const {
    const double now = meloLogMs();
    if (drainLoad_ && now - drainStartMs_ >= 1000) return true;
    if (!mixerEnded_.load()) return false;
    if (sinkInEnd_.load() + 2 * GST_MSECOND < mixOutEnd_.load()) return false;
    const double holdMs = (estimatedOutputLead().sink + double(sinkInDur_.load()) / GST_SECOND) * 1000;
    return now - sinkInMs_.load() >= holdMs;
}

void AudioEngine::setOutputRate(int rate) {
    std::fprintf(stderr, "[%9.1f] [audio] output rate %d -> %d\n", meloLogMs(), outputRate_, rate);
    outputRate_ = rate;
    mixRate_ = rate;
    GstCaps* caps = gst_caps_new_simple("audio/x-raw", "rate", G_TYPE_INT, rate, nullptr);
    if (mixCaps_) g_object_set(mixCaps_, "caps", caps, nullptr);
    gst_caps_unref(caps);
    lead_.reset();
    leadLoggedMs_ = -1;
    noteOutputChange();
}

SourceFormat AudioEngine::currentSourceFormat() const {
    if (drainLoad_) return {};
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d ? d->decodedFormat() : SourceFormat{};
}

bool AudioEngine::neutralSettings() const {
    if (preampDb_ != 0 || balance_ != 0 || currentGainDb() != 0 || incoming_ || parametricActive() || crossfeed_)
        return false;
    if (current_ && !current_->gainSettled()) return false;
    return std::all_of(eqBands_.cbegin(), eqBands_.cend(), [](double db) { return db == 0; });
}

bool AudioEngine::stagesSettled() const {
    return meloParametricSettled(peq_) && meloCrossfeedSettled(xfeed_);
}

bool AudioEngine::stagesSettled(GstClockTime end) const {
    return meloParametricSettled(peq_, end) && meloCrossfeedSettled(xfeed_, end);
}

bool AudioEngine::neutral() const {
    return neutralSettings() && stagesSettled();
}

bool AudioEngine::stagesExact() const {
    return neutral() && masterGain_ == 1.0;
}

bool AudioEngine::bitPerfect() const {
    if (!stagesExact()) return false;
    const SourceFormat f = currentSourceFormat();
    if (f.isFloat || f.rate != outputRate_ || f.channels < 1 || f.channels > 2 || f.depth <= 0 || f.depth > 24)
        return false;
    if (const ServerReading s = server(); s.present && !s.keeps(f.depth)) return false;
    return outputExact() && deviceHolds(f);
}

static GstCaps* sinkCaps(GstElement* sink) {
    GstPad* pad = sink ? gst_element_get_static_pad(sink, "sink") : nullptr;
    GstCaps* caps = pad ? gst_pad_get_current_caps(pad) : nullptr;
    if (pad) gst_object_unref(pad);
    return caps;
}

bool AudioEngine::outputExact() const {
    GstCaps* caps = sinkCaps(audibleReal_);
    int rate = 0;
    if (caps) gst_structure_get_int(gst_caps_get_structure(caps, 0), "rate", &rate);
    if (caps) gst_caps_unref(caps);
    if (rate != outputRate_) return false;
    if (hasProperty(audibleReal_, "exclusive")) return hasProperty(audibleReal_, "exclusive-active") && exclusive();
    if (const ServerReading s = server(); s.present) return s.graphRate == outputRate_ && s.deviceRate == outputRate_;
    return defaultSink_ == DefaultSink::Fake;
}

bool AudioEngine::deviceHolds(const SourceFormat& f) const {
    GstCaps* caps = sinkCaps(audibleReal_);
    GstAudioInfo info;
    const bool known = caps && gst_audio_info_from_caps(&info, caps);
    if (caps) gst_caps_unref(caps);
    if (!known || GST_AUDIO_INFO_CHANNELS(&info) != 2) return false;
    return GST_AUDIO_INFO_IS_FLOAT(&info) || f.depth <= GST_AUDIO_INFO_DEPTH(&info);
}

SignalPath AudioEngine::readPath() const {
    SignalPath p;
    if (const SourceDeck* d = drainLoad_ ? nullptr : incoming_ ? incoming_.get() : current_.get()) {
        const SourceFormat f = d->sourceFormat();
        p.sourceRate = f.rate;
        p.sourceChannels = f.channels;
        p.sourceDepth = f.depth;
        p.sourceFloat = f.isFloat;
        p.bitrate = f.kbps;
        p.bitrateAverage = f.kbpsAverage;
        p.codec = f.codec;
        p.trackId = QString::fromStdString(d->owner());
        p.copy = QString::fromStdString(d->copy());
    }
    p.outputRate = outputRate_;
    int sinkRate = 0;
    if (GstCaps* caps = sinkCaps(audibleReal_)) {
        GstAudioInfo info;
        if (gst_audio_info_from_caps(&info, caps)) {
            p.outputFormat = QString::fromLatin1(gst_audio_format_to_string(GST_AUDIO_INFO_FORMAT(&info)));
            sinkRate = GST_AUDIO_INFO_RATE(&info);
        }
        gst_caps_unref(caps);
    }
    p.systemRate = sinkRate;
    if (const ServerReading s = server(); s.present) {
        p.systemRate = s.graphRate;
        const int depth = p.sourceFloat ? 24 : p.sourceDepth;
        if (!s.deviceFormat.isEmpty() && (s.deviceDepth == 0 || (depth > 0 && s.deviceDepth < depth)))
            p.mixerFormat = s.deviceFormat;
        if (s.api == QLatin1String("bluez5"))
            p.mixerBluetooth = s.codec.isEmpty() ? QStringLiteral("Bluetooth") : bluetoothCodecName(s.codec);
        p.mixerVolume = s.volume;
        p.mixerMuted = s.muted;
    }
    p.exclusive = exclusive();
    p.gainDb = currentGainDb();
    p.eq = preampDb_ != 0 || std::any_of(eqBands_.cbegin(), eqBands_.cend(), [](double db) { return db != 0; });
    p.parametric = parametricActive() ? parametric_.name : QString();
    p.crossfeed = crossfeed_;
    p.balance = balance_;
    p.volume = masterVolume();
    p.fading = incoming_ != nullptr;
    p.bitPerfect = bitPerfect();
    if (const ServerReading s = server(); s.present && !s.deviceName.isEmpty()) {
        p.device = s.deviceName;
    } else {
        std::lock_guard<std::mutex> l(deviceMutex_);
        p.device = device_;
    }
    return p;
}

bool AudioEngine::pathPending(const PathReadings& r) {
    if (!r.playing) return false;
    if (r.waiting || !r.sourceRate || !r.sinkCaps) return true;
    if (r.exactSink && r.sinkRate != r.outputRate) return true;
    return r.pipeWire && (!r.freshReading || r.graphRate != r.outputRate || r.deviceRate != r.outputRate);
}

AudioEngine::PathReadings AudioEngine::pathReadings(const SignalPath& p) const {
    PathReadings r;
    r.playing = current_ || incoming_ || drainLoad_;
    r.waiting = drainLoad_.has_value();
    r.sourceRate = p.sourceRate;
    r.outputRate = outputRate_;
    if (GstCaps* caps = sinkCaps(audibleReal_)) {
        r.sinkCaps = true;
        gst_structure_get_int(gst_caps_get_structure(caps, 0), "rate", &r.sinkRate);
        gst_caps_unref(caps);
    }
    r.exactSink = factoryOf(audibleReal_) == "alsasink" || (hasProperty(audibleReal_, "exclusive") && exclusive());
    if (const ServerReading s = server(); s.present) {
        r.pipeWire = true;
        r.graphRate = s.graphRate;
        r.deviceRate = s.deviceRate;
        r.freshReading = !pwReadingWanted_ || s.readings != pwReadingAt_;
    }
    return r;
}

void AudioEngine::holdDeviceReads(bool hold) {
    {
        std::lock_guard<std::mutex> l(deviceMutex_);
        deviceHeld_ = hold;
        if (hold && deviceSink_) gst_object_unref(std::exchange(deviceSink_, nullptr));
    }
    if (hold) deviceReads_.waitForDone();
}

void AudioEngine::readDevice(GstElement* sink) {
    std::lock_guard<std::mutex> l(deviceMutex_);
    if (deviceHeld_) return;
    if (deviceSink_) gst_object_unref(deviceSink_);
    deviceSink_ = GST_ELEMENT(gst_object_ref(sink));
    deviceSinkGen_ = deviceGen_;
    if (deviceBusy_) return;
    deviceBusy_ = true;
    deviceReads_.start([this] {
        for (;;) {
            GstElement* sink = nullptr;
            unsigned gen = 0;
            {
                std::lock_guard<std::mutex> l(deviceMutex_);
                sink = std::exchange(deviceSink_, nullptr);
                gen = deviceSinkGen_;
                if (!sink) { deviceBusy_ = false; return; }
            }
            GstAudioRingBuffer* ring = nullptr;
            if (GST_IS_AUDIO_BASE_SINK(sink)) {
                GST_OBJECT_LOCK(sink);
                if ((ring = GST_AUDIO_BASE_SINK(sink)->ringbuffer)) gst_object_ref(ring);
                GST_OBJECT_UNLOCK(sink);
            }
            const QString dev = deviceOf_(sink);
            if (ring) gst_object_unref(ring);
            gst_object_unref(sink);
            bool changed = false;
            {
                std::lock_guard<std::mutex> l(deviceMutex_);
                if (gen != deviceGen_) continue;
                changed = dev != device_;
                device_ = dev;
            }
            if (changed) QMetaObject::invokeMethod(this, [this] { schedulePath(); }, Qt::QueuedConnection);
        }
    });
}

void AudioEngine::noteOutputChange() {
    deviceStale_ = true;
    if (const ServerReading s = server(); s.present) {
        pwReadingAt_ = s.readings;
        pwReadingWanted_ = true;
    }
    notePathChange();
}

void AudioEngine::settlePath() {
    if (deviceStale_ && audibleReal_ && (current_ || incoming_) && !server().present) {
        deviceStale_ = false;
        readDevice(audibleReal_);
    }
    SignalPath now = readPath();
    if (pathPending(pathReadings(now))) {
        if (pathHeldMs_ < 0) pathHeldMs_ = meloLogMs();
        if (meloLogMs() - pathHeldMs_ < 2000) {
            now.outputFormat = path_.outputFormat;
            now.systemRate = path_.systemRate;
            now.exclusive = path_.exclusive;
            now.bitPerfect = path_.bitPerfect && stagesExact();
            if (!paused_) schedulePath();
        }
    } else {
        pwReadingWanted_ = false;
        pathHeldMs_ = -1;
    }
    if (now == path_ && !forcePath_) return;
    forcePath_ = false;
    path_ = now;
    emit signalPathChanged();
}

void AudioEngine::pathFromStream(bool format) {
    QMetaObject::invokeMethod(this, [this, format] {
        if (!format) { schedulePath(); return; }
        forcePath_ = true;
        notePathChange();
    }, Qt::QueuedConnection);
}

void AudioEngine::noteSource(const SourceDeck* deck) {
    if (formatOwner_.load() != deck) return;
    const SourceFormat f = deck->decodedFormat();
    if (!f.depth) return;
    nextFrom_ = GST_CLOCK_TIME_NONE;
    sourceDepth_ = f.depth;
    sourceRate_ = f.rate;
}

bool AudioEngine::ditherNone(GstClockTime end) {
    guint64 from = nextFrom_.load();
    if (from != GST_CLOCK_TIME_NONE && (!GST_CLOCK_TIME_IS_VALID(end) || end > from)
        && nextFrom_.compare_exchange_strong(from, GST_CLOCK_TIME_NONE)) {
        sourceDepth_ = nextDepth_.load();
        sourceRate_ = nextRate_.load();
    }
    if (!ditherNone_.load() || !stagesSettled(end)) return false;
    const int mix = mixRate_.load(), source = sourceRate_.load(), device = deviceRate_.load();
    if ((source && source != mix) || (device && device != mix)) return false;
    const int depth = deviceDepth_.load();
    return depth == 0 || sourceDepth_.load() <= depth;
}

static void setDither(GstElement* conv, bool none) {
    g_object_set(conv, "dithering", none ? GST_AUDIO_DITHER_NONE : GST_AUDIO_DITHER_TPDF,
                 "dithering-threshold", 32u, "noise-shaping", GST_AUDIO_NOISE_SHAPING_NONE, nullptr);
}

void AudioEngine::watchDither(GstElement* conv) {
    if (!conv) return;
    struct Watch { AudioEngine* e; bool none; };
    const bool none = ditherNone_.load();
    setDither(conv, none);
    GstPad* in = gst_element_get_static_pad(conv, "sink");
    if (!in) return;
    gst_pad_add_probe(in, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_BUFFER_LIST),
        [](GstPad* pad, GstPadProbeInfo* info, gpointer user) {
            auto* w = static_cast<Watch*>(user);
            GstClockTime end = GST_CLOCK_TIME_NONE;
            if (GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info); b && (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)
                && GST_BUFFER_PTS_IS_VALID(b) && GST_BUFFER_DURATION_IS_VALID(b))
                end = GST_BUFFER_PTS(b) + GST_BUFFER_DURATION(b);
            const bool none = w->e->ditherNone(end);
            if (none == w->none) return GST_PAD_PROBE_OK;
            w->none = none;
            GstElement* conv = gst_pad_get_parent_element(pad);
            if (!conv) return GST_PAD_PROBE_OK;
            setDither(conv, none);
            GstPad* out = gst_element_get_static_pad(conv, "src");
            GstCaps* inCaps = gst_pad_get_current_caps(pad);
            GstCaps* outCaps = out ? gst_pad_get_current_caps(out) : nullptr;
            if (inCaps && outCaps && !GST_BASE_TRANSFORM_GET_CLASS(conv)->set_caps(GST_BASE_TRANSFORM(conv), inCaps, outCaps))
                std::fprintf(stderr, "[%9.1f] [audio] %s: the converter would not rebuild for dither %s\n", meloLogMs(),
                             GST_OBJECT_NAME(conv), none ? "none" : "tpdf");
            if (outCaps) gst_caps_unref(outCaps);
            if (inCaps) gst_caps_unref(inCaps);
            if (out) gst_object_unref(out);
            gst_object_unref(conv);
            return GST_PAD_PROBE_OK;
        }, new Watch{this, none}, [](gpointer p) { delete static_cast<Watch*>(p); });
    gst_object_unref(in);
}

void AudioEngine::loadTrack(const QString& pathOrUri, const QString& trackId, double startAt) {
    loadTrack(DeckSpec{pathOrUri, trackId, startAt});
}

void AudioEngine::loadTrack(const DeckSpec& spec, bool startIsStart) {
    loadAt(spec, rateFor(spec.sourceRate), startIsStart);
}

void AudioEngine::loadAt(const DeckSpec& spec, int rate, bool startIsStart, std::unique_ptr<SourceDeck> loaded) {
    if (!pipeline_) return;
    copyCutAt_ = -1;
    dropArmed();
    dropSwitch();
    const QString& pathOrUri = spec.uri;
    const QString& trackId = spec.trackId;
    const double startAt = spec.startAt;
    const bool cut = tailCut_ || ((current_ || incoming_) && !currentEnded_);
    const bool ended = !cut && !pipelineErrored_ && (current_ || !retiring_.empty() || mixerEnded_.load());
    if (ended && !loaded && !tailDrained()) {
        if (!drainLoad_) drainStartMs_ = meloLogMs();
        drainLoad_ = spec;
        drainListen_.reset();
        drainStartIsStart_ = startIsStart;
        drainEndAt_ = -1;
        drainTimer_.start();
        return;
    }
    drainLoad_.reset();
    drainListen_.reset();
    drainTimer_.stop();
    fadeTimer_.stop();
    fadeFrozen_ = false;
    forgetReplacement();
    if (incoming_) reportEnded(incoming_.get());
    if (current_) reportEnded(current_.get());
    incoming_.reset();
    switchedIn_ = nullptr;
    retiring_.clear();
    current_.reset();
    currentTrack_ = trackId;
    incomingTrack_.clear();
    videoIncoming_.reset();
    clearHold();
    dropCutDeck();
    videoCurrent_ = takePreparedVideo(trackId, "loading");
    startPictureClock(videoCurrent_.get());
    if (videoCurrent_) videoCurrent_->start();
    if (!copyCutting_) emit videoChanged();
    const bool reset = pipelineErrored_ || mixerEnded_.load() || rate != outputRate_;
    if (loaded) gst_element_set_locked_state(loaded->bin(), TRUE);
    if (reset) {
        holdDeviceReads(true);
        gst_element_set_state(pipeline_, GST_STATE_NULL);
        holdDeviceReads(false);
        pipelineErrored_ = false;
        mixerEnded_.store(false);
        sinkStarted_ = false;
        if (swapSinkPending_) {
            swapSink();
            rate = rateFor(spec.sourceRate);
        }
        if (rate != outputRate_) setOutputRate(rate);
        tailCut_ = false;
        mixOutEnd_ = 0;
        sinkInEnd_ = 0;
    }
    currentEnded_ = false;
    deviceStale_ = true;
    if (cut && !reset) cutTail();
    if (loaded) {
        current_ = std::move(loaded);
        currentGainDb_ = spec.gainDb;
        followNeutral();
        currentStartAt_ = startAt;
        currentStartIsStart_ = startIsStart;
        currentHeard_ = std::make_shared<std::atomic<bool>>(true);
        startMuted_ = false;
        nextFrom_ = GST_CLOCK_TIME_NONE;
        formatOwner_ = current_.get();
        noteSource(current_.get());
        if (gst_element_set_state(pipeline_, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE)
            std::fprintf(stderr, "[%9.1f] [audio] pipeline refused PLAYING\n", meloLogMs());
        gst_element_set_locked_state(current_->bin(), FALSE);
        current_->joinAt(reset ? 0 : GST_CLOCK_TIME_NONE);
        paused_ = false;
        return;
    }
    current_ = makeDeck(pathOrUri, false, trackId, spec.copy);
    current_->setGain(dbToLinearGain(spec.gainDb));
    currentGainDb_ = spec.gainDb;
    followNeutral();
    {
        SourceDeck* raw = current_.get();
        currentStartAt_ = startAt;
        currentStartIsStart_ = startIsStart;
        auto heard = std::make_shared<std::atomic<bool>>(false);
        currentHeard_ = heard;
        startMuted_ = startAt > 0;
        if (startMuted_) raw->setVolume(0.0);
        nextFrom_ = GST_CLOCK_TIME_NONE;
        formatOwner_ = raw;
        raw->onFirstBuffer([this, raw, heard] {
            heard->store(true);
            noteSource(raw);
            QMetaObject::invokeMethod(this, [this, raw] {
                if (current_.get() != raw) return;
                if (startMuted_) {
                    std::fprintf(stderr, "[%9.1f] [audio] starting at %.2f\n", meloLogMs(), currentStartAt_);
                    raw->seekTo(currentStartAt_, currentStartIsStart_);
                    raw->setVolume(1.0);
                    startMuted_ = false;
                }
            }, Qt::QueuedConnection);
        });
    }
    if (gst_element_set_state(pipeline_, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE)
        std::fprintf(stderr, "[%9.1f] [audio] pipeline refused PLAYING\n", meloLogMs());
    current_->syncState();
    paused_ = false;
}

bool AudioEngine::pipelinePlaying() const {
    if (!pipeline_) return false;
    GstState st = GST_STATE_NULL, pending = GST_STATE_VOID_PENDING;
    gst_element_get_state(pipeline_, &st, &pending, 0);
    return st == GST_STATE_PLAYING || pending == GST_STATE_PLAYING;
}

void AudioEngine::crossfadeTo(const QString& pathOrUri, double seconds, const QString& trackId, double startAt) {
    crossfadeTo(DeckSpec{pathOrUri, trackId, startAt}, seconds);
}

void AudioEngine::crossfadeTo(const DeckSpec& spec, double seconds) {
    if (!pipeline_) return;
    settleJoin();
    dropSwitch();
    const QString& pathOrUri = spec.uri;
    const QString& trackId = spec.trackId;
    const double startAt = spec.startAt;
    if (!current_ || seconds <= 0 || pipelineErrored_ || paused_ || rateChangeFor(spec.sourceRate)) {
        loadAt(spec, rateFor(spec.sourceRate));
        return;
    }
    disarmNext();
    drainLoad_.reset();
    drainTimer_.stop();
    if (incoming_) {
        fadeTimer_.stop();
        incoming_->setVolume(1.0);
        retiring_.clear();
        if (current_) reportEnded(current_.get());
        retiring_.push_back(std::move(current_));
        promoteIncoming();
    }
    forgetReplacement();
    incoming_ = makeDeck(pathOrUri, true, trackId, spec.copy);
    incomingTrack_ = trackId;
    videoIncoming_ = takePreparedVideo(trackId, "fading to");
    startPictureClock(videoIncoming_.get());
    dissolveOutgoing_ = (videoIncoming_ && videoIncoming_->hasFrame()) || (incoming_->muxedVideo() && videoWanted_);
    dissolveFrom_ = -1;
    if (videoIncoming_) videoIncoming_->start();
    emit videoChanged();
    incoming_->setVolume(0.0);
    incoming_->setGain(dbToLinearGain(spec.gainDb));
    incomingGainDb_ = spec.gainDb;
    followNeutral();
    pendingIncomingSeek_ = startAt > 0 ? startAt : -1;
    pendingIncomingStart_ = true;
    incomingFading_ = false;
    SourceDeck* raw = incoming_.get();
    std::fprintf(stderr, "[%9.1f] [xfade] deck created, waiting for first buffer (fade %.1fs)\n", meloLogMs(), seconds);
    nextFrom_ = GST_CLOCK_TIME_NONE;
    formatOwner_ = raw;
    incoming_->onFirstBuffer([this, raw, seconds] {
        std::fprintf(stderr, "[%9.1f] [xfade] first buffer from incoming deck\n", meloLogMs());
        noteSource(raw);
        QMetaObject::invokeMethod(this, [this, raw, seconds] {
            if (incoming_.get() != raw) {
                std::fprintf(stderr, "[%9.1f] [xfade] fade-start ignored: deck superseded\n", meloLogMs());
                return;
            }
            std::fprintf(stderr, "[%9.1f] [xfade] fade started\n", meloLogMs());
            incomingFading_ = true;
            if (pendingIncomingSeek_ >= 0) {
                incoming_->seekTo(pendingIncomingSeek_, pendingIncomingStart_);
                pendingIncomingSeek_ = -1;
            }
            fadeSeconds_ = seconds;
            incoming_->startFade(true, seconds);
            if (current_) current_->startFade(false, seconds);
            fadeInDoneMs_ = -1;
            if (paused_) fadeFrozen_ = true;
            else fadeTimer_.start();
        }, Qt::QueuedConnection);
    });
    incoming_->syncState();
    paused_ = false;
}

static constexpr double kSwitchGuardS = 0.1;
static constexpr int kSwitchSeeks = 4;
static constexpr double kSwitchMissS = 0.25;
static constexpr double kSwitchLoadMs = 30000;
static constexpr double kSwitchCaptureS = 0.8;
static constexpr double kSwitchSearchS = 0.15;

bool AudioEngine::switchCopy(const DeckSpec& spec, double offset, double seconds) {
    return switchCopy(spec, offset, seconds, SwitchPlan{});
}

bool AudioEngine::switchCopy(const DeckSpec& spec, double offset, double seconds, const SwitchPlan& plan) {
    settleJoin();
    if (!pipeline_ || !current_ || pipelineErrored_ || currentEnded_ || drainLoad_ || copyCutHeld() || replacing_)
        return false;
    dropSwitch();
    disarmNext();
    if (incoming_) finishFadeNow();
    auto deck = makeDeck(spec.uri, true, spec.trackId, spec.copy);
    deck->holdForSeek();
    deck->setVolume(0.0);
    deck->setGain(dbToLinearGain(spec.gainDb));
    SourceDeck* raw = deck.get();
    switchDeck_ = std::move(deck);
    switchSpec_ = spec;
    switchOffset_ = offset;
    switchFade_ = seconds;
    switchPlan_ = plan;
    switchMadeMs_ = meloLogMs();
    switchSeekMs_ = -1;
    switchSeeks_ = 0;
    switchStart_ = -1;
    switchDeadlineMs_ = meloLogMs() + kSwitchLoadMs;
    switchCut_ = switchLinear_ = false;
    switchPhase_ = Placing::Loading;
    switchJoinNs_ = -1;
    const quint64 seq = ++switchSeq_;
    raw->onFirstBuffer([this, raw, seq] {
        QMetaObject::invokeMethod(this, [this, raw, seq] {
            if (switchDeck_.get() == raw && switchSeq_ == seq && switchPhase_ == Placing::Loading) firstSwitchBuffer(raw);
        }, Qt::QueuedConnection);
    });
    raw->syncState();
    switchTimer_.start();
    std::fprintf(stderr, "[%9.1f] [copy] %s loads its copy beside the playing one, %+.3f s\n", meloLogMs(),
                 qPrintable(spec.trackId), offset);
    return true;
}

void AudioEngine::firstSwitchBuffer(SourceDeck* raw) {
    const int rate = raw->decodedFormat().rate;
    if (rate > 0) switchSpec_.sourceRate = rate;
    switchCut_ = targetRate_ == 0 && rateChangeFor(switchSpec_.sourceRate);
    if (switchCut_) {
        raw->setRate(rateFor(switchSpec_.sourceRate));
        raw->setVolume(1.0);
    }
    seekSwitch();
}

void AudioEngine::seekSwitch() {
    SourceDeck* d = switchDeck_.get();
    if (!d || !current_) return;
    const double waited = (meloLogMs() - (switchSeekMs_ >= 0 ? switchSeekMs_ : switchMadeMs_)) / 1000.0;
    switchLeadS_ = std::clamp(switchSeeks_ ? waited * 1.5 + 0.2 : waited + 0.2, 0.3, 5.0);
    const double playing = std::max(0.0, current_->positionSeconds());
    switchStart_ = std::max(0.0, playing + switchOffset_ + switchLeadS_);
    if (switchPlan_.start >= 0 && switchPlan_.asap) {
        switchStart_ = switchPlan_.start;
        switchOffset_ = switchStart_ - (playing + switchLeadS_);
    } else if (switchPlan_.start >= 0) {
        switchStart_ = std::max(switchStart_, switchPlan_.start);
    }
    const double from = std::max(0.0, switchStart_ - kSwitchCaptureS);
    ++switchSeq_;
    d->holdForSeek(switchStart_);
    if (!switchCut_) d->startFadeAt(true, switchFade_, switchStart_);
    if (!d->seekTo(from, true)) {
        abandonSwitch(QStringLiteral("the new copy cannot seek"));
        return;
    }
    switchSeekMs_ = meloLogMs();
    switchDeadlineMs_ = switchSeekMs_ + seekTimeoutMs_;
    switchPhase_ = Placing::Holding;
    ++switchSeeks_;
    std::fprintf(stderr, "[%9.1f] [copy] new copy seeks to %.2f s to hold at %.2f s, the playing one at %.2f s\n",
                 meloLogMs(), from, switchStart_, playing);
}

bool AudioEngine::missSwitch(double behind, const char* what) {
    if (switchSeeks_ < kSwitchSeeks) {
        std::fprintf(stderr, "[%9.1f] [copy] new copy %s by %.3f s; placed again\n", meloLogMs(), what, std::abs(behind));
        seekSwitch();
        return true;
    }
    if (std::abs(behind) > kSwitchMissS) {
        abandonSwitch(QStringLiteral("the new copy could not be placed in time"));
        return true;
    }
    return false;
}

void AudioEngine::tickSwitch() {
    SourceDeck* d = switchDeck_.get();
    if (!d || !current_) { switchTimer_.stop(); return; }
    if (paused_) switchDeadlineMs_ = std::max(switchDeadlineMs_, meloLogMs() + 5000);
    if (meloLogMs() > switchDeadlineMs_) { abandonSwitch(QStringLiteral("stream stalled")); return; }
    if (switchPhase_ == Placing::Loading) return;
    const int64_t now = int64_t(d->mixerTimelineNow());
    if (switchPhase_ == Placing::Joined) {
        if (now >= switchJoinNs_) promoteSwitch();
        return;
    }
    if (switchPhase_ == Placing::Holding && !d->ready()) return;
    const int64_t toMixer = current_->streamToMixerNs();
    if (toMixer == INT64_MIN || current_->seekPending()) return;
    const double held = d->heldSeconds();
    if (held < 0) return;
    const double oldAt = held - switchOffset_;
    const double ahead = double(int64_t(std::llround(oldAt * GST_SECOND)) + toMixer - now) / GST_SECOND;
    if (switchPhase_ == Placing::Holding) {
        const bool late = ahead < kSwitchGuardS + kSwitchSearchS;
        const bool early = ahead > switchLeadS_ + 3.0 && !(switchPlan_.start >= 0 && !switchPlan_.asap);
        if ((late || early) && missSwitch(std::min(ahead, 0.0), late ? "landed late" : "landed too far ahead"))
            return;
        switchPhase_ = Placing::Comparing;
        switchDeadlineMs_ = meloLogMs() + ahead * 1000 + 5000;
    }
    if (switchPhase_ == Placing::Comparing) {
        const double end = current_->trailEnd();
        const double need = switchStart_ - 0.35 - switchOffset_ + kSwitchSearchS;
        if (end >= 0 && end < need && ahead > kSwitchGuardS + kSwitchSearchS) return;
        compareSwitch();
        return;
    }
    if (switchPhase_ != Placing::Placed) {
        if (switchPhase_ == Placing::Asking && !switchCut_ && ahead < kSwitchGuardS) missSwitch(ahead, "compared too late");
        return;
    }
    if (switchCut_) {
        const double heard = copyHeardPosition();
        if (heard < oldAt) return;
        if (heard - oldAt > kSwitchMissS && missSwitch(oldAt - heard, "heard past its start")) return;
        cutToSwitch();
        return;
    }
    if (ahead < kSwitchGuardS) {
        if (missSwitch(ahead, "placed late")) return;
        const int64_t soon = now + int64_t(kSwitchGuardS * GST_SECOND);
        if (switchLinear_) d->startFadeAt(true, switchFade_, switchStart_);
        switchLinear_ = false;
        joinSwitch(soon, double(soon - toMixer) / GST_SECOND);
        return;
    }
    joinSwitch(int64_t(std::llround(oldAt * GST_SECOND)) + toMixer, oldAt);
}

void AudioEngine::compareSwitch() {
    const DeckTrail old = current_->trail(), fresh = switchDeck_->trail();
    const double offset = switchOffset_, from = switchStart_ - 0.75, to = switchStart_ - 0.35;
    const quint64 seq = switchSeq_;
    const std::shared_ptr<Alive> alive = alive_;
    switchPhase_ = Placing::Asking;
    QThreadPool::globalInstance()->start([alive, old, fresh, offset, from, to, seq] {
        const CopyAlignment a = alignCopies(old, fresh, offset, from, to, kSwitchSearchS);
        std::lock_guard<std::mutex> lk(alive->m);
        if (!alive->engine) return;
        AudioEngine* e = alive->engine;
        QMetaObject::invokeMethod(e, [e, a, seq] {
            if (e->switchSeq_ != seq || !e->switchDeck_ || e->switchPhase_ != Placing::Asking) return;
            std::fprintf(stderr, "[%9.1f] [copy] the sound %s at %+.4f s (peak %.2f, the print said %+.3f)\n", meloLogMs(),
                         a.found ? "meets" : "does not settle; the print's offset stays", a.offset, a.peak, e->switchOffset_);
            e->switchOffset_ = a.offset;
            e->switchLinear_ = a.found;
            if (!e->switchCut_) e->switchDeck_->startFadeAt(true, e->switchFade_, e->switchStart_, a.found);
            e->switchPhase_ = Placing::Placed;
            e->tickSwitch();
        }, Qt::QueuedConnection);
    });
}

void AudioEngine::joinSwitch(int64_t atNs, double oldAt) {
    SourceDeck* d = switchDeck_.get();
    current_->startFadeAt(false, switchFade_, oldAt + (switchStart_ - d->heldSeconds()), switchLinear_);
    d->joinAt(GstClockTime(atNs));
    switchShift_ = d->heldSeconds() - oldAt;
    switchJoinNs_ = atNs;
    switchPhase_ = Placing::Joined;
    const double ahead = double(atNs - int64_t(d->mixerTimelineNow())) / GST_SECOND;
    switchDeadlineMs_ = meloLogMs() + ahead * 1000 + 5000;
    std::fprintf(stderr, "[%9.1f] [copy] new copy from %.4f s meets the playing one at %.4f s, %.0f ms ahead, %s fade\n",
                 meloLogMs(), d->heldSeconds(), oldAt, ahead * 1000, switchLinear_ ? "equal-gain" : "equal-power");
}

void AudioEngine::promoteSwitch() {
    switchTimer_.stop();
    if (incoming_) finishFadeNow();
    std::fprintf(stderr, "[%9.1f] [copy] new copy heard after %.0f ms\n", meloLogMs(), meloLogMs() - switchMadeMs_);
    const double was = current_ ? current_->positionSeconds() : -1;
    switchFloor_ = was >= 0 ? was + switchShift_ : -1;
    incoming_ = std::move(switchDeck_);
    switchedIn_ = incoming_.get();
    incomingTrack_ = switchSpec_.trackId;
    incomingGainDb_ = switchSpec_.gainDb;
    pendingIncomingSeek_ = -1;
    incomingFading_ = true;
    fadeSeconds_ = switchFade_;
    switchJoinNs_ = -1;
    switchPhase_ = Placing::Loading;
    videoIncoming_ = std::move(videoCurrent_);
    dropCutDeck();
    if (videoIncoming_)
        setOwnerMap(videoIncoming_.get(), switchPlan_.picture ? *switchPlan_.picture : switchedMap(videoIncoming_->map(), switchOffset_));
    dissolveOutgoing_ = false;
    formatOwner_ = incoming_.get();
    noteSource(incoming_.get());
    forcePath_ = true;
    followNeutral();
    fadeInDoneMs_ = -1;
    if (paused_) fadeFrozen_ = true;
    else fadeTimer_.start();
    emit videoChanged();
    emit copyAudible(switchSpec_.trackId, switchSpec_.copy);
}

void AudioEngine::cutToSwitch() {
    std::unique_ptr<SourceDeck> next = std::move(switchDeck_);
    switchTimer_.stop();
    switchPhase_ = Placing::Loading;
    const DeckSpec spec{switchSpec_.uri, switchSpec_.trackId, next->heldSeconds(), switchSpec_.sourceRate,
                        switchSpec_.gainDb, switchSpec_.copy};
    std::fprintf(stderr, "[%9.1f] [copy] %s cuts to its loaded copy at %.3f s, %d -> %d Hz\n", meloLogMs(),
                 qPrintable(spec.trackId), spec.startAt, outputRate_, rateFor(spec.sourceRate));
    std::unique_ptr<VideoDeck> following = std::move(videoPending_);
    const QString followingTrack = std::exchange(videoPendingTrack_, QString());
    std::unique_ptr<VideoDeck> picture = std::move(videoCurrent_);
    dropCutDeck();
    if (picture) {
        setOwnerMap(picture.get(), switchPlan_.picture ? *switchPlan_.picture
                                                       : switchedMap(picture->map(), switchOffset_));
        seekPicture(picture.get(), spec.startAt);
    }
    videoPending_ = std::move(picture);
    videoPendingTrack_ = currentTrack_;
    const auto held = lastMainPixels_;
    const QString heldTrack = lastMainTrack_;
    const bool stayPaused = paused_;
    const double duration = next->durationSeconds();
    copyCutting_ = true;
    loadAt(spec, rateFor(spec.sourceRate), false, std::move(next));
    copyCutting_ = false;
    copyCutAt_ = spec.startAt;
    copyCutDuration_ = duration;
    lastMainPixels_ = held;
    lastMainTrack_ = heldTrack;
    videoPending_ = std::move(following);
    videoPendingTrack_ = followingTrack;
    if (stayPaused) setPaused(true);
    emit videoChanged();
    emit copyAudible(spec.trackId, spec.copy);
}

void AudioEngine::dropSwitch() {
    switchTimer_.stop();
    resumeSwitch_.reset();
    ++switchSeq_;
    switchPhase_ = Placing::Loading;
    if (!switchDeck_) return;
    if (switchJoinNs_ >= 0 && current_) current_->setVolume(1.0);
    switchDeck_.reset();
    switchJoinNs_ = -1;
    switchSeekMs_ = -1;
    switchSeeks_ = 0;
}

void AudioEngine::abandonSwitch(const QString& message) {
    if (switchPhase_ == Placing::Loading) { failSwitch(message); return; }
    const DeckSpec spec = switchSpec_;
    const double offset = switchOffset_;
    std::fprintf(stderr, "[%9.1f] [copy] new copy of %s not placed (%s): loaded where the song is\n", meloLogMs(),
                 qPrintable(spec.trackId), qPrintable(message));
    dropSwitch();
    QMetaObject::invokeMethod(this, [this, spec, offset] { emit copySwitchDropped(spec.trackId, spec.copy, offset); },
                              Qt::QueuedConnection);
}

void AudioEngine::failSwitch(const QString& message) {
    const DeckSpec spec = switchSpec_;
    std::fprintf(stderr, "[%9.1f] [copy] new copy of %s failed: %s\n", meloLogMs(), qPrintable(spec.trackId),
                 qPrintable(message));
    dropSwitch();
    QMetaObject::invokeMethod(this, [this, spec, message] { emit copySwitchFailed(spec.trackId, spec.copy, message); },
                              Qt::QueuedConnection);
}

double AudioEngine::fadeProgress() const {
    if (!incoming_ || !(fadeTimer_.isActive() || fadeFrozen_)) return 0.0;
    return incoming_->fadeProgress();
}

void AudioEngine::onFadeTick() {
    if (!incoming_) { fadeTimer_.stop(); return; }
    if (!incoming_->fadeDone()) return;
    if (fadeInDoneMs_ < 0) fadeInDoneMs_ = meloLogMs();
    const bool outDone = !current_ || current_->fadeDone() || current_->seekPending();
    if (!outDone && meloLogMs() - fadeInDoneMs_ < 1000) return;
    if (!outDone)
        std::fprintf(stderr, "[%9.1f] [xfade] outgoing curve still running 1 s after the incoming one; retiring it\n",
                     meloLogMs());
    std::fprintf(stderr, "[%9.1f] [xfade] fade complete\n", meloLogMs());
    fadeTimer_.stop();
    incoming_->endFade(1.0);
    if (current_) reportEnded(current_.get());
    retiring_.push_back(std::move(current_));
    promoteIncoming();
    emit videoChanged();
    retiring_.clear();
}

void AudioEngine::promoteIncoming() {
    switchedIn_ = nullptr;
    currentHeard_.reset();
    current_ = std::move(incoming_);
    currentTrack_ = std::move(incomingTrack_);
    incomingTrack_.clear();
    currentGainDb_ = incomingGainDb_;
    videoCurrent_ = std::move(videoIncoming_);
    currentEnded_ = false;
    clearHold();
    followNeutral();
}

bool AudioEngine::armNext(const DeckSpec& spec) {
    settleJoin();
    if (!pipeline_ || !current_ || incoming_ || switchDeck_ || drainLoad_ || currentEnded_ || pipelineErrored_
        || rateChangeFor(spec.sourceRate))
        return false;
    disarmNext();
    GstState now = GST_STATE_NULL, pending = GST_STATE_VOID_PENDING;
    gst_element_get_state(pipeline_, &now, &pending, 0);
    if (pending == GST_STATE_VOID_PENDING && now >= GST_STATE_PAUSED) buildArmed(spec);
    else armWaiting_ = spec;
    std::fprintf(stderr, "[%9.1f] [audio] %s armed to follow, from %.2f s%s\n", meloLogMs(), qPrintable(spec.trackId),
                 spec.startAt, armWaiting_ ? " (once the output has started)" : "");
    return true;
}

void AudioEngine::buildArmed(const DeckSpec& spec) {
    auto deck = makeDeck(spec.uri, true, spec.trackId, spec.copy);
    deck->waitForJoin(spec.startAt);
    deck->setGain(dbToLinearGain(spec.gainDb));
    SourceDeck* raw = deck.get();
    const double startAt = spec.startAt;
    deck->onFirstBuffer([this, raw, startAt] {
        if (startAt <= 0) return;
        QMetaObject::invokeMethod(this, [this, raw, startAt] {
            if (armed_.get() == raw) raw->seekTo(startAt, true);
        }, Qt::QueuedConnection);
    });
    std::unique_ptr<SourceDeck> earlier;
    {
        std::lock_guard<std::mutex> lk(armMutex_);
        earlier = std::exchange(armed_, std::move(deck));
        armedAfter_ = current_.get();
        armedJoined_ = false;
    }
    earlier.reset();
    armedTrack_ = spec.trackId;
    armedGainDb_ = spec.gainDb;
    raw->syncState();
}

void AudioEngine::disarmNext() {
    settleJoin();
    dropArmed();
}

void AudioEngine::dropArmed() {
    std::unique_ptr<SourceDeck> dropped;
    {
        std::lock_guard<std::mutex> lk(armMutex_);
        dropped = std::move(armed_);
        armedAfter_ = nullptr;
        armedJoined_ = false;
    }
    armedTrack_.clear();
    armedGainDb_ = 0;
    armWaiting_.reset();
}

bool AudioEngine::nextArmed() const {
    if (armWaiting_) return !currentEnded_;
    std::lock_guard<std::mutex> lk(armMutex_);
    return armed_ != nullptr;
}

void AudioEngine::settleJoin() {
    std::unique_ptr<SourceDeck> next;
    const SourceDeck* after = nullptr;
    {
        std::lock_guard<std::mutex> lk(armMutex_);
        if (!armedJoined_) return;
        next = std::move(armed_);
        after = std::exchange(armedAfter_, nullptr);
        armedJoined_ = false;
    }
    if (current_.get() == after && !incoming_) { adoptJoined(std::move(next)); return; }
    armedTrack_.clear();
    armedGainDb_ = 0;
}

bool AudioEngine::copyCutHeld() const {
    if (copyCutAt_ < 0 || !current_ || incoming_) return false;
    if (current_->outputSeconds() < 0) return true;
    GstState now = GST_STATE_NULL, pending = GST_STATE_VOID_PENDING;
    gst_element_get_state(pipeline_, &now, &pending, 0);
    return now != GST_STATE_PLAYING || pending != GST_STATE_VOID_PENDING;
}

double AudioEngine::copyHeardPosition() {
    const double pos = position();
    if (pos < 0) return -1;
    const OutputLead l = measureOutputLead();
    return std::max(0.0, pos - (l.measured ? l.total() : outputLatencySeconds()));
}

void AudioEngine::setTargetRate(int rate) {
    if (rate == targetRate_) return;
    targetRate_ = rate;
    disarmNext();
}

bool AudioEngine::joinOnEos(SourceDeck* ending) {
    std::lock_guard<std::mutex> lk(armMutex_);
    if (!armed_ || armedAfter_ != ending || armedJoined_ || !armed_->ready()) return false;
    const double expect = ending->expectedEnd(), last = ending->lastStreamEnd();
    if (last >= 0 && endsShort(last, expect)) {
        std::fprintf(stderr, "[%9.1f] [audio] ended at %.2f s, short of %.2f s: no join\n", meloLogMs(), last, expect);
        return false;
    }
    const int64_t end = ending->outputEndMixerNs();
    if (const SourceFormat f = armed_->decodedFormat(); f.depth) {
        nextDepth_ = f.depth;
        nextRate_ = f.rate;
        nextFrom_ = end < 0 ? 0 : guint64(end);
    }
    armed_->joinAt(end < 0 ? GST_CLOCK_TIME_NONE : GstClockTime(end));
    armedJoined_ = true;
    return true;
}

void AudioEngine::adoptJoined(std::unique_ptr<SourceDeck> next) {
    forgetReplacement();
    retiring_.push_back(std::move(current_));
    current_ = std::move(next);
    currentTrack_ = std::exchange(armedTrack_, QString());
    currentGainDb_ = std::exchange(armedGainDb_, 0.0);
    formatOwner_ = current_.get();
    forcePath_ = true;
    followNeutral();
    currentHeard_.reset();
    currentStartAt_ = 0;
    startMuted_ = false;
    currentEnded_ = false;
    clearHold();
    dropCutDeck();
    videoCurrent_ = takePreparedVideo(currentTrack_, "joining");
    startPictureClock(videoCurrent_.get());
    if (videoCurrent_) videoCurrent_->start();
    std::fprintf(stderr, "[%9.1f] [audio] %s joined\n", meloLogMs(), qPrintable(currentTrack_));
    emit videoChanged();
    emit joined(currentTrack_);
}

void AudioEngine::setCurrentEndAt(double seconds, const QString& trackId) {
    if (!std::isfinite(seconds)) return;
    settleJoin();
    const QString& owner = drainLoad_ ? drainLoad_->trackId : incoming_ ? incomingTrack_ : currentTrack_;
    if (!trackId.isEmpty() && !owner.isEmpty() && trackId != owner) return;
    const double end = seconds < 0 ? -1 : seconds;
    if (drainLoad_) { drainEndAt_ = end; return; }
    if (SourceDeck* d = incoming_ ? incoming_.get() : current_.get()) d->setEndAt(end);
}

void AudioEngine::stop(bool keepPreparedVideo) {
    dropArmed();
    dropSwitch();
    copyCutAt_ = -1;
    const bool cut = (current_ || incoming_) && !currentEnded_;
    const bool ended = !cut && !pipelineErrored_ && (current_ || !retiring_.empty());
    drainLoad_.reset();
    drainListen_.reset();
    drainTimer_.stop();
    dropVideoDecks(keepPreparedVideo);
    fadeTimer_.stop();
    fadeFrozen_ = false;
    forgetReplacement();
    if (incoming_) reportEnded(incoming_.get());
    if (current_) reportEnded(current_.get());
    incoming_.reset();
    switchedIn_ = nullptr;
    if (!ended) retiring_.clear();
    else if (current_) retiring_.push_back(std::move(current_));
    current_.reset();
    currentTrack_.clear();
    incomingTrack_.clear();
    currentGainDb_ = incomingGainDb_ = 0;
    currentEnded_ = false;
    followNeutral();
    if (!pipeline_) return;
    if (cut) cutTail();
    if (!ended) gst_element_set_state(pipeline_, GST_STATE_PAUSED);
}

void AudioEngine::cutTail() {
    tailCutFrom_ = GST_CLOCK_TIME_NONE;
    tailCutSkip_ = true;
    tailCut_ = true;
    clearSinkBuffer();
}

void AudioEngine::clearSinkBuffer() {
    if (!audibleReal_ || !GST_IS_AUDIO_BASE_SINK(audibleReal_)) return;
    if (GstAudioRingBuffer* ring = GST_AUDIO_BASE_SINK(audibleReal_)->ringbuffer)
        gst_audio_ring_buffer_clear_all(ring);
}

void AudioEngine::setPaused(bool paused) {
    if (!pipeline_ || paused_ == paused) return;
    settleJoin();
    paused_ = paused;
    if (!paused && resumeSwitch_) {
        const SwitchResume again = *std::exchange(resumeSwitch_, std::nullopt);
        if (!switchCopy(again.spec, again.offset, again.fade))
            QMetaObject::invokeMethod(this, [this, again] {
                emit copySwitchDropped(again.spec.trackId, again.spec.copy, again.offset);
            }, Qt::QueuedConnection);
    }
    if (paused) {
        if (fadeTimer_.isActive()) { fadeTimer_.stop(); fadeFrozen_ = true; }
    } else if (fadeFrozen_) {
        fadeFrozen_ = false;
        fadeInDoneMs_ = -1;
        fadeTimer_.start();
    }
    GstState was = GST_STATE_NULL, pending = GST_STATE_VOID_PENDING;
    gst_element_get_state(pipeline_, &was, &pending, 0);
    gst_element_set_state(pipeline_, paused ? GST_STATE_PAUSED : GST_STATE_PLAYING);
    if (paused && was == GST_STATE_PAUSED && pending != GST_STATE_VOID_PENDING) {
        GstIterator* it = gst_bin_iterate_elements(GST_BIN(pipeline_));
        gst_iterator_foreach(it, [](const GValue* v, gpointer) {
            gst_element_set_state(GST_ELEMENT(g_value_get_object(v)), GST_STATE_PAUSED);
        }, nullptr);
        gst_iterator_free(it);
    }
    if (!paused) {
        deviceStale_ = true;
        schedulePath();
    }
}

void AudioEngine::finishFadeNow() {
    if (!incoming_) return;
    fadeTimer_.stop();
    fadeFrozen_ = false;
    if (current_) current_->endFade(0.0);
    incoming_->endFade(1.0);
    if (current_) reportEnded(current_.get());
    retiring_.push_back(std::move(current_));
    promoteIncoming();
    emit videoChanged();
    retiring_.clear();
    std::fprintf(stderr, "[%9.1f] [xfade] fade cut short\n", meloLogMs());
}

void AudioEngine::listenHead(const QString& path, double seconds, double from, std::function<void(bool, double)> done) {
    if (drainLoad_) { drainListen_ = PendingListen{path, seconds, from, std::move(done)}; return; }
    SourceDeck* deck = incoming_ ? incoming_.get() : current_.get();
    if (!deck) return;
    deck->listen(std::make_shared<PcmHead>(path, seconds, from), [this, done = std::move(done)](bool ok, double start) {
        QMetaObject::invokeMethod(this, [done, ok, start] { if (done) done(ok, start); }, Qt::QueuedConnection);
    });
}

void AudioEngine::finishListening() {
    if (current_) current_->finishListening();
}

struct MeasurePool { GstTaskPool parent; };
struct MeasurePoolClass { GstTaskPoolClass parent_class; };
G_DEFINE_TYPE(MeasurePool, measure_pool, GST_TYPE_TASK_POOL)

namespace {
struct PoolJob { GstTaskPoolFunction func; gpointer data; };

gpointer idleThread(gpointer p) {
#ifdef Q_OS_LINUX
    const sched_param idle{};
    sched_setscheduler(0, SCHED_IDLE, &idle);
#elif defined(Q_OS_WIN)
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_IDLE);
#endif
    const std::unique_ptr<PoolJob> job(static_cast<PoolJob*>(p));
    job->func(job->data);
    return nullptr;
}
}

static void measure_pool_class_init(MeasurePoolClass* k) {
    GstTaskPoolClass* c = GST_TASK_POOL_CLASS(k);
    c->prepare = [](GstTaskPool*, GError**) {};
    c->cleanup = [](GstTaskPool*) {};
    c->push = [](GstTaskPool*, GstTaskPoolFunction func, gpointer data, GError** error) -> gpointer {
        auto* job = new PoolJob{func, data};
        GThread* t = g_thread_try_new("melo-measure", idleThread, job, error);
        if (!t) delete job;
        return t;
    };
    c->join = [](GstTaskPool*, gpointer id) { if (id) g_thread_join(static_cast<GThread*>(id)); };
    c->dispose_handle = [](GstTaskPool*, gpointer id) { if (id) g_thread_unref(static_cast<GThread*>(id)); };
}
static void measure_pool_init(MeasurePool*) {}

namespace {
struct AheadMeter {
    std::unique_ptr<LoudnessMeter> meter;
    bool bad = false;
};

GstPadProbeReturn aheadProbe(GstPad*, GstPadProbeInfo* info, gpointer user) {
    AheadMeter& m = *static_cast<AheadMeter*>(user);
    if (m.bad) return GST_PAD_PROBE_OK;
    if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM) {
        GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
        if (GST_EVENT_TYPE(ev) != GST_EVENT_CAPS) return GST_PAD_PROBE_OK;
        GstCaps* caps = nullptr;
        gst_event_parse_caps(ev, &caps);
        GstAudioInfo ai;
        if (!caps || !gst_audio_info_from_caps(&ai, caps)) m.bad = true;
        else if (!m.meter) m.meter = std::make_unique<LoudnessMeter>(GST_AUDIO_INFO_RATE(&ai), GST_AUDIO_INFO_CHANNELS(&ai));
        else if (m.meter->rate() != GST_AUDIO_INFO_RATE(&ai) || m.meter->channels() != GST_AUDIO_INFO_CHANNELS(&ai)) m.bad = true;
        return GST_PAD_PROBE_OK;
    }
    if (!m.meter) return GST_PAD_PROBE_OK;
    GstMapInfo map;
    GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
    if (!gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
    m.meter->add(reinterpret_cast<const float*>(map.data), map.size / (sizeof(float) * size_t(m.meter->channels())));
    gst_buffer_unmap(buf, &map);
    return GST_PAD_PROBE_OK;
}

std::pair<double, double> measureStream(const std::string& uri, double duration, const std::atomic<bool>& stop) {
    constexpr std::pair<double, double> none{NAN, NAN};
    GstElement* pipe = gst_pipeline_new(nullptr);
    GstElement* dec = gst_element_factory_make("uridecodebin", nullptr);
    GstElement* conv = gst_element_factory_make("audioconvert", nullptr);
    GstElement* capsf = gst_element_factory_make("capsfilter", nullptr);
    GstElement* sink = gst_element_factory_make("fakesink", nullptr);
    if (!pipe || !dec || !conv || !capsf || !sink) {
        for (GstElement* e : {pipe, dec, conv, capsf, sink})
            if (e) gst_object_unref(e);
        return none;
    }
    g_object_set(dec, "uri", uri.c_str(), nullptr);
    meloGuardStreamDemuxers(dec, uri);
    g_signal_connect(dec, "source-setup", G_CALLBACK(+[](GstElement*, GstElement* src, gpointer) {
        if (g_object_class_find_property(G_OBJECT_GET_CLASS(src), "user-agent"))
            g_object_set(src, "user-agent", "melo-measure", nullptr);
    }), nullptr);
    GstCaps* f32 = gst_caps_from_string("audio/x-raw,format=F32LE,layout=interleaved");
    g_object_set(capsf, "caps", f32, nullptr);
    gst_caps_unref(f32);
    g_object_set(sink, "sync", FALSE, nullptr);
    gst_bin_add_many(GST_BIN(pipe), dec, conv, capsf, sink, nullptr);
    gst_element_link_many(conv, capsf, sink, nullptr);
    g_signal_connect(dec, "pad-added", G_CALLBACK(+[](GstElement*, GstPad* pad, gpointer conv) {
        GstCaps* c = gst_pad_get_current_caps(pad);
        if (!c) c = gst_pad_query_caps(pad, nullptr);
        const bool audio = c && !gst_caps_is_empty(c)
            && g_str_has_prefix(gst_structure_get_name(gst_caps_get_structure(c, 0)), "audio/");
        if (c) gst_caps_unref(c);
        GstPad* in = gst_element_get_static_pad(GST_ELEMENT(conv), "sink");
        if (audio && !gst_pad_is_linked(in)) gst_pad_link(pad, in);
        gst_object_unref(in);
    }), conv);
    AheadMeter meter;
    GstPad* in = gst_element_get_static_pad(sink, "sink");
    gst_pad_add_probe(in, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM), aheadProbe,
                      &meter, nullptr);
    gst_object_unref(in);
    GstBus* bus = gst_element_get_bus(pipe);
    GstTaskPool* pool = GST_TASK_POOL(g_object_new(measure_pool_get_type(), nullptr));
    gst_bus_set_sync_handler(bus, +[](GstBus*, GstMessage* msg, gpointer pool) {
        GstStreamStatusType type;
        if (GST_MESSAGE_TYPE(msg) != GST_MESSAGE_STREAM_STATUS) return GST_BUS_PASS;
        gst_message_parse_stream_status(msg, &type, nullptr);
        const GValue* v = gst_message_get_stream_status_object(msg);
        if (type == GST_STREAM_STATUS_TYPE_CREATE && v && G_VALUE_HOLDS_OBJECT(v) && GST_IS_TASK(g_value_get_object(v)))
            gst_task_set_pool(GST_TASK(g_value_get_object(v)), GST_TASK_POOL(pool));
        return GST_BUS_PASS;
    }, pool, nullptr);
    bool whole = false;
    if (gst_element_set_state(pipe, GST_STATE_PLAYING) != GST_STATE_CHANGE_FAILURE) {
        while (!stop) {
            GstMessage* msg = gst_bus_timed_pop_filtered(bus, 100 * GST_MSECOND,
                                                         GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
            if (!msg) continue;
            whole = GST_MESSAGE_TYPE(msg) == GST_MESSAGE_EOS;
            gst_message_unref(msg);
            break;
        }
    }
    gst_element_set_state(pipe, GST_STATE_NULL);
    gst_bus_set_sync_handler(bus, nullptr, nullptr, nullptr);
    gst_object_unref(bus);
    gst_object_unref(pipe);
    gst_object_unref(pool);
    if (!whole || stop || meter.bad || !meter.meter || duration <= 0) return none;
    if (meter.meter->seconds() < 0.9 * duration) return none;
    return {meter.meter->integrated(), meter.meter->samplePeak()};
}
}

void AudioEngine::measureAhead(const QString& url, double duration, std::function<void(double, double)> done) {
    cancelMeasure();
    aheads_.erase(std::remove_if(aheads_.begin(), aheads_.end(), [](const std::shared_ptr<Ahead>& a) {
        if (!a->finished) return false;
        a->worker.join();
        return true;
    }), aheads_.end());
    auto a = std::make_shared<Ahead>();
    ahead_ = a;
    aheads_.push_back(a);
    a->worker = std::thread([a, alive = alive_, uri = url.toStdString(), duration, done = std::move(done)] {
        const auto [lufs, peak] = measureStream(uri, duration, a->stop);
        {
            std::lock_guard<std::mutex> lk(alive->m);
            if (alive->engine && !a->stop)
                QMetaObject::invokeMethod(alive->engine, [a, done, lufs, peak] { if (!a->stop) done(lufs, peak); },
                                          Qt::QueuedConnection);
        }
        a->finished = true;
    });
}

void AudioEngine::cancelMeasure() {
    if (ahead_) ahead_->stop = true;
    ahead_.reset();
}

bool AudioEngine::raiseStart(double seconds, bool start) {
    if (seconds <= 0) return false;
    settleJoin();
    if (drainLoad_) {
        drainLoad_->startAt = seconds;
        drainStartIsStart_ = start;
        if (drainListen_) drainListen_->from = seconds;
        return true;
    }
    if (incoming_) {
        if (incoming_.get() == replacing_ || incomingFading_) return false;
        pendingIncomingSeek_ = seconds;
        pendingIncomingStart_ = start;
        incoming_->listenFrom(seconds);
        return true;
    }
    if (!current_ || !currentHeard_ || currentHeard_->load()) return false;
    currentStartAt_ = seconds;
    currentStartIsStart_ = start;
    startMuted_ = true;
    current_->setVolume(0.0);
    current_->listenFrom(seconds);
    return true;
}

std::optional<AudioEngine::Metered> AudioEngine::currentLoudness() const {
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    const auto l = d ? d->runningLoudness() : std::nullopt;
    if (!l) return std::nullopt;
    return Metered{l->lufs, l->peak, l->seconds, QString::fromStdString(d->copy())};
}

void AudioEngine::setCurrentGainDb(double db, double rampSeconds) {
    if (!std::isfinite(db)) return;
    settleJoin();
    if (drainLoad_) { drainLoad_->gainDb = db; followNeutral(); return; }
    SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    if (!d) return;
    if (db == (incoming_ ? incomingGainDb_ : currentGainDb_) && d->gainSettled()) return;
    (incoming_ ? incomingGainDb_ : currentGainDb_) = db;
    d->rampGain(dbToLinearGain(db), rampSeconds);
    followNeutral();
    gainSettledTick_ = false;
    gainWatch_.start();
}

double AudioEngine::currentGainDb() const {
    if (drainLoad_) return drainLoad_->gainDb;
    return incoming_ ? incomingGainDb_ : currentGainDb_;
}

void AudioEngine::seekTo(double seconds, bool cutFade) {
    seekToDecks(seconds, cutFade);
    emit seeked();
}

void AudioEngine::seekToStart(double seconds) {
    seekToDecks(seconds, false, true);
    emit seeked();
}

void AudioEngine::endMeasure() {
    settleJoin();
    SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    if (d) reportEnded(d);
}

void AudioEngine::reportEnded(SourceDeck* d) {
    if (const auto l = d->endLoudness())
        emit loudnessMeasured(QString::fromStdString(d->owner()), l->lufs, l->peak, QString::fromStdString(d->copy()),
                              l->seconds, l->whole);
}

void AudioEngine::seekToDecks(double seconds, bool cutFade, bool start) {
    settleJoin();
    const bool placed = switchDeck_ && switchPhase_ != Placing::Loading;
    const SwitchResume again{switchSpec_, switchOffset_, switchFade_};
    seekDecks(seconds, cutFade, start);
    if (!placed || !switchDeck_) return;
    dropSwitch();
    if (paused_) {
        resumeSwitch_ = again;
        std::fprintf(stderr, "[%9.1f] [copy] a seek in a pause moved the playing copy: its new copy is placed on resume\n",
                     meloLogMs());
        return;
    }
    std::fprintf(stderr, "[%9.1f] [copy] a seek moved the playing copy: its new copy is placed again\n", meloLogMs());
    if (!switchCopy(again.spec, again.offset, again.fade))
        QMetaObject::invokeMethod(this, [this, again] {
            emit copySwitchDropped(again.spec.trackId, again.spec.copy, again.offset);
        }, Qt::QueuedConnection);
}

void AudioEngine::seekDecks(double seconds, bool cutFade, bool start) {
    copyCutAt_ = -1;
    switchFloor_ = -1;
    keepCutDeckThrough(std::max(0.0, seconds));
    cutClockOwner_.clear();
    const double s = std::max(0.0, seconds);
    if (drainLoad_) {
        drainLoad_->startAt = s;
        drainStartIsStart_ = start;
        if (drainListen_ && start) drainListen_->from = s;
        else drainListen_.reset();
        return;
    }
    if (incoming_ && incoming_.get() == replacing_) {
        pendingIncomingSeek_ = s;
        pendingIncomingStart_ = start;
        if (VideoDeck* v = videoOf(incoming_.get(), videoIncoming_)) seekPicture(v, s);
        return;
    }
    if (incoming_) {
        if (!cutFade) {
            if (!incoming_->seekTo(s, start)) {
                pendingIncomingSeek_ = s;
                pendingIncomingStart_ = start;
            }
            if (VideoDeck* v = videoOf(incoming_.get(), videoIncoming_)) seekPicture(v, s);
            return;
        }
        finishFadeNow();
    }
    if (current_ && currentEnded_ && mixerEnded_.load()) {
        const DeckSpec spec{QString::fromStdString(current_->uri()), currentTrack_, s, 0, currentGainDb_,
                            QString::fromStdString(current_->copy())};
        loadAt(spec, rateFor(spec.sourceRate), start);
        return;
    }
    if (current_) current_->seekTo(s, start);
    if (VideoDeck* v = videoOf(current_.get(), videoCurrent_)) seekPicture(v, s);
}

std::unique_ptr<VideoDeck> AudioEngine::makeVideoDeck(const QString& url) {
    QString uri = url;
    if (!uri.contains("://")) uri = QUrl::fromLocalFile(url).toString();
    auto deck = std::make_unique<VideoDeck>(uri.toStdString(),
        videoPlanar_ ? VideoDeck::Output::Planar : VideoDeck::Output::Rgba);
    videoLostReported_ = nullptr;
    deck->onFirstFrame([this] {
        QMetaObject::invokeMethod(this, [this] { emit videoChanged(); }, Qt::QueuedConnection);
    });
    deck->onSeekLanded([this] {
        QMetaObject::invokeMethod(this, [this] { emit seeked(); }, Qt::QueuedConnection);
    });
    return deck;
}

void AudioEngine::dropVideoDecks(bool keepPrepared) {
    settleJoin();
    clearHold();
    bool had = videoCurrent_ || videoIncoming_ || (videoPending_ && !keepPrepared);
    for (SourceDeck* d : {current_.get(), incoming_.get()})
        if (d && d->muxedVideo() && d->muxedVideo()->shown()) { d->setMuxedVideoShown(false); had = true; }
    dropCutDeck();
    cutFallback_ = {};
    videoCurrent_.reset();
    videoIncoming_.reset();
    if (!keepPrepared) {
        videoPending_.reset();
        videoPendingTrack_.clear();
    }
    if (had) emit videoChanged();
}

void AudioEngine::dropFailedVideoDecks() {
    bool dropped = false;
    QString lost;
    if (cutDeck_.deck && cutDeck_.deck->failed()) {
        std::fprintf(stderr, "[%9.1f] [video] cut deck %s failed, dropping\n", meloLogMs(), cutDeck_.deck->name());
        failedCutOwner_ = cutDeck_.owner;
        failedCut_ = cutDeck_.cut;
        cutDeck_ = {};
    }
    for (auto* d : {&videoCurrent_, &videoIncoming_, &videoPending_}) {
        if (*d && (*d)->failed()) {
            std::fprintf(stderr, "[%9.1f] [video] %s failed, dropping\n", meloLogMs(), (*d)->name());
            if (d == &videoIncoming_) lost = incomingTrack_;
            else if (d == &videoCurrent_ && !incoming_) lost = currentTrack_;
            d->reset();
            dropped = true;
        }
    }
    if (dropped) emit videoChanged();
    if (!lost.isEmpty()) emit videoLost(lost);
}

std::unique_ptr<VideoDeck> AudioEngine::takePreparedVideo(const QString& trackId, const char* doing) {
    std::unique_ptr<VideoDeck> deck = std::move(videoPending_);
    const QString was = std::exchange(videoPendingTrack_, QString());
    if (!deck) return deck;
    if (!was.isEmpty() && !trackId.isEmpty() && was != trackId) {
        std::fprintf(stderr, "[%9.1f] [video] prerolled deck for %s dropped, %s %s\n", meloLogMs(),
                     qPrintable(was), doing, qPrintable(trackId));
        return {};
    }
    const double age = meloLogMs() - deck->builtMs();
    if (!deck->hasFrame() && age >= preparedVideoTimeoutMs_) {
        std::fprintf(stderr, "[%9.1f] [video] %s has no picture after %.1f s, dropped; %s %s\n", meloLogMs(),
                     deck->name(), age / 1000.0, doing, qPrintable(trackId));
        return {};
    }
    return deck;
}

void AudioEngine::watchVideo() {
    static constexpr double kStarved = 5.0;
    std::unique_ptr<VideoDeck>& slot = incoming_ ? videoIncoming_ : videoCurrent_;
    if (!slot) return;
    if (slot->failed()) { dropFailedVideoDecks(); return; }
    if (slot.get() == videoLostReported_ || slot->starvedSeconds() < kStarved) return;
    videoLostReported_ = slot.get();
    std::fprintf(stderr, "[%9.1f] [video] %s has no picture for %.1f s of audio\n", meloLogMs(), slot->name(),
                 slot->starvedSeconds());
    emit videoLost(incoming_ ? incomingTrack_ : currentTrack_);
}

void AudioEngine::setVideoWanted(bool on) {
    settleJoin();
    videoWanted_ = on;
#ifdef MELO_DEV_SWITCHES
    if (on && qEnvironmentVariableIsSet("MELO_LAZY_WARM")) {
        std::vector<std::string> codecs;
        for (const QString& c : videoCodecs_) codecs.push_back(c.toStdString());
        VideoDeck::warmDecoders(codecs);
    }
#endif
    if (!on) clearHold();
    bool any = false;
    for (SourceDeck* d : {current_.get(), incoming_.get()})
        if (d && d->muxedVideo() && d->muxedVideo()->shown() != on) { d->setMuxedVideoShown(on); any = true; }
    if (any) emit videoChanged();
}

void AudioEngine::dropVideoDecksIfUnwanted() {
    settleJoin();
    if (!videoWanted_) dropVideoDecks();
}

void AudioEngine::setMuxedVideo(const QString& url) {
    if (muxedUrls_.size() > 32) muxedUrls_.clear();
    muxedUrls_.insert(url);
}

VideoDeck* AudioEngine::videoOf(SourceDeck* audio, const std::unique_ptr<VideoDeck>& separate) const {
    if (separate) return separate.get();
    VideoDeck* v = audio ? audio->muxedVideo() : nullptr;
    return v && v->shown() ? v : nullptr;
}

bool AudioEngine::videoFromAudioDeck() const {
    SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d && d->muxedVideo() && d->muxedVideo()->shown();
}

uint64_t AudioEngine::muxedFramesIn() const {
    SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d && d->muxedVideo() ? d->muxedVideo()->framesIn() : 0;
}

void AudioEngine::attachVideo(const QString& url, bool incoming, const QString& trackId, double offsetSeconds) {
    attachVideo(url, incoming, trackId, SyncMap::single(offsetSeconds));
}

void AudioEngine::attachVideo(const QString& url, bool incoming, const QString& trackId, const SyncMap& map) {
    settleJoin();
    if (!videoWanted_) {
        std::fprintf(stderr, "[%9.1f] [video] engine ignores %s: not wanted\n", meloLogMs(), qPrintable(trackId));
        return;
    }
    if (incoming) {
        if (drainLoad_ && videoPending_ && !videoPendingTrack_.isEmpty() && videoPendingTrack_ == drainLoad_->trackId) {
            std::fprintf(stderr, "[%9.1f] [video] next picture for %s refused, %s waits with its own\n", meloLogMs(),
                         qPrintable(trackId), qPrintable(videoPendingTrack_));
            return;
        }
        prepareVideo(url, trackId, map, 0);
        return;
    }
    if (drainLoad_) {
        const QString& waiting = drainLoad_->trackId;
        if (!trackId.isEmpty() && !waiting.isEmpty() && trackId != waiting) {
            std::fprintf(stderr, "[%9.1f] [video] attach for %s refused, waiting for %s\n", meloLogMs(),
                         qPrintable(trackId), qPrintable(waiting));
            return;
        }
        prepareVideo(url, trackId.isEmpty() ? waiting : trackId, map, drainLoad_->startAt);
        return;
    }
    SourceDeck* audio = incoming_ ? incoming_.get() : current_.get();
    if (!audio) return;
    const QString& playing = incoming_ ? incomingTrack_ : currentTrack_;
    if (!trackId.isEmpty() && trackId != playing) {
        std::fprintf(stderr, "[%9.1f] [video] attach for %s refused, playing %s\n", meloLogMs(),
                     qPrintable(trackId), qPrintable(playing));
        return;
    }
    logOutputLead(lead_.value() ? measureOutputLead() : estimatedOutputLead(), true);
    auto deck = makeVideoDeck(url);
    deck->setMap(map);
    seekPicture(deck.get(), std::max(audio->positionSeconds(), 0.0), 0.05);
    deck->start();
    if (incoming_) videoIncoming_ = std::move(deck);
    else videoCurrent_ = std::move(deck);
    emit videoChanged();
}

void AudioEngine::discardPendingVideo() { videoPending_.reset(); videoPendingTrack_.clear(); }

void AudioEngine::prepareVideo(const QString& url, const QString& trackId, const SyncMap& map, double startAt) {
    logOutputLead(lead_.value() ? measureOutputLead() : estimatedOutputLead(), true);
    videoPending_ = makeVideoDeck(url);
    videoPendingTrack_ = trackId;
    videoPending_->setMap(map);
    seekPicture(videoPending_.get(), startAt, 0.05);
}
bool AudioEngine::hasVideoDeck() const {
    if (drainLoad_) {
        if (!videoPending_ || !(videoPendingTrack_.isEmpty() || drainLoad_->trackId.isEmpty()
                                || videoPendingTrack_ == drainLoad_->trackId))
            return false;
        return videoPending_->hasFrame() || meloLogMs() - videoPending_->builtMs() < preparedVideoTimeoutMs_;
    }
    return incoming_ ? videoOf(incoming_.get(), videoIncoming_) != nullptr
                     : videoOf(current_.get(), videoCurrent_) != nullptr;
}

OutputLead AudioEngine::estimatedOutputLead() const {
    OutputLead l;
    if (audioQueue_) {
        guint64 ns = 0;
        g_object_get(audioQueue_, "max-size-time", &ns, nullptr);
        l.mix = double(ns) / GST_SECOND;
    }
    if (hasProperty(audibleReal_, "buffer-time")) {
        gint64 us = 0;
        g_object_get(audibleReal_, "buffer-time", &us, nullptr);
        l.sink = double(us) / 1e6;
    } else if (audibleReal_ && GST_IS_BASE_SINK(audibleReal_)) {
        l.sink = double(gst_base_sink_get_latency(GST_BASE_SINK(audibleReal_))) / GST_SECOND;
    }
    return l;
}

void AudioEngine::resolveAudibleReal() {
    if (!audibleSink_ || audibleReal_ != audibleSink_ || !GST_IS_BIN(audibleSink_)) return;
    GstElement* real = realSink(audibleSink_);
    if (real == audibleReal_) { gst_object_unref(real); return; }
    gst_object_unref(audibleReal_);
    audibleReal_ = real;
}

OutputLead AudioEngine::measureOutputLead() {
    resolveAudibleReal();
    OutputLead l;
    SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    if (d && !d->seekPending()) {
        const double gap = d->positionSeconds() - d->outputSeconds();
        if (d->outputSeconds() >= 0 && gap > 0 && gap < 2) l.deck = gap;
        const int64_t out = d->outputMixerNs(), in = sinkInNs_.load(std::memory_order_relaxed);
        if (out >= 0 && in >= 0 && out > in && out - in < 2 * int64_t(GST_SECOND)) l.mix = double(out - in) / GST_SECOND;
    }
    if (!audibleReal_ || !GST_IS_AUDIO_BASE_SINK(audibleReal_)) { l.measured = audibleReal_ != nullptr; return l; }
    auto* sink = GST_AUDIO_BASE_SINK(audibleReal_);
    GstAudioRingBuffer* ring = sink->ringbuffer;
    if (!ring || !gst_audio_ring_buffer_is_acquired(ring) || !sink->provided_clock
        || !GST_IS_AUDIO_CLOCK(sink->provided_clock))
        return l;
    const int rate = GST_AUDIO_INFO_RATE(&ring->spec.info);
    const auto lead = sinkLeadSeconds(sink->next_sample,
                                      gst_audio_clock_get_time(GST_AUDIO_CLOCK(sink->provided_clock)), rate);
    if (!lead) return l;
    l.sink = *lead;
    l.device = rate > 0 ? double(gst_audio_ring_buffer_delay(ring)) / rate : 0;
    l.measured = true;
    return l;
}

void AudioEngine::sampleOutputLead() {
    const OutputLead l = measureOutputLead();
    if (!l.measured) return;
    lead_.add(l.total());
    if (hasVideoDeck()) logOutputLead(l, false);
}

double AudioEngine::outputLatencySeconds() const {
    if (const auto v = lead_.value()) return *v;
    return estimatedOutputLead().total();
}

void AudioEngine::logOutputLead(const OutputLead& l, bool force) {
    const double now = meloLogMs(), v = outputLatencySeconds();
    if (!force && leadLoggedMs_ >= 0 && (now - leadLoggedMs_ < 1000 || std::abs(v - leadLogged_) < 0.005)) return;
    leadLoggedMs_ = now;
    leadLogged_ = v;
    const auto ms = [](double s) { return int(std::lround(s * 1000)); };
    std::fprintf(stderr, "[%9.1f] [video] output lead %d ms%s: deck %d + mix %d + sink %d (device %d) on %s, sync %+d ms\n",
                 now, ms(v), l.measured ? "" : " estimated", ms(l.deck), ms(l.mix), ms(l.sink), ms(l.device),
                 factoryOf(audibleReal_).c_str(), videoSyncMs_);
}

double AudioEngine::videoPositionFor(double audioSeconds, double offsetSeconds) const {
    return std::max(0.0, audioSeconds - videoLeadSeconds() + offsetSeconds);
}

static constexpr double kSameCut = 1e-3;

static bool headRunsFromStart(const SyncMap& map) {
    const auto& segs = map.segments();
    return !segs.empty() && (segs.front().from <= 0 || segs.front().videoAt <= kSameCut);
}

std::optional<double> AudioEngine::videoPositionFor(double audioSeconds, const SyncMap& map) const {
    const double t = audioSeconds - videoLeadSeconds();
    if (const auto v = map.videoAt(t)) return std::max(0.0, *v);
    const auto& segs = map.segments();
    if (headRunsFromStart(map) && t < segs.front().from)
        return std::max(0.0, segs.front().videoAt + (t - segs.front().from));
    return std::nullopt;
}

void AudioEngine::seekPicture(VideoDeck* v, double audioSeconds, double skipUnder) {
    if (!v) return;
    cutFallback_ = {};
    const SyncMap map = v->map();
    std::optional<double> at = videoPositionFor(audioSeconds, map);
    if (parkedOwner_ == v->name()) parkedOwner_.clear();
    if (!at) {
        const auto from = map.nextCoveredFrom(audioSeconds - videoLeadSeconds());
        if (!from) return;
        at = std::max(0.0, map.videoAt(*from).value_or(0));
        parkedOwner_ = v->name();
        parkedAt_ = *from;
        std::fprintf(stderr, "[%9.1f] [video] %s waits in the map's gap for %.2f s, at video %.2f\n", meloLogMs(),
                     v->name(), *from, *at);
    } else if (*at <= skipUnder) {
        return;
    }
    v->seekTo(*at);
}

void AudioEngine::showGap(VideoDeck* v, double audioSeconds) {
    const SyncMap map = v->map();
    if (gapOwner_ != v->name()) {
        gapOwner_ = v->name();
        std::fprintf(stderr, "[%9.1f] [video] no match at %.2f s in %s's map: the artwork shows\n", meloLogMs(),
                     audioSeconds - videoLeadSeconds(), v->name());
    }
    if (parkedOwner_ == v->name())
        if (const auto at = map.videoAt(parkedAt_)) v->frameAt(std::max(0.0, *at));
}

void AudioEngine::dropCutDeck() {
    if (!cutDeck_.deck) return;
    std::fprintf(stderr, "[%9.1f] [video] cut deck %s dropped\n", meloLogMs(), cutDeck_.deck->name());
    cutDeck_ = {};
    cutStill_.reset();
    cutMixFrom_ = -1;
}

void AudioEngine::setOwnerMap(VideoDeck* v, const SyncMap& map) {
    v->setMap(map);
    if (cutDeck_.owner == v->name()) dropCutDeck();
    if (cutClockOwner_ == v->name()) cutClockOwner_.clear();
    if (cutFallback_.owner == v->name()) cutFallback_ = {};
}

static constexpr double kPreroll = 4.0;

static bool sameCut(const SyncMap::Cut& a, const SyncMap::Cut& b) {
    return std::abs(a.at - b.at) < kSameCut && std::abs(a.videoAt - b.videoAt) < kSameCut;
}

std::optional<SyncMap::Cut> AudioEngine::upcomingCut(const SyncMap& map, double t) const {
    auto next = map.nextCut(t);
    const auto& segs = map.segments();
    if (next && headRunsFromStart(map) && std::abs(next->at - segs.front().from) < kSameCut)
        next = map.nextCut(next->at);
    return next;
}

void AudioEngine::keepCutDeckThrough(double audioSeconds) {
    if (!cutDeck_.deck) return;
    const VideoDeck* owner = nullptr;
    for (const VideoDeck* d : {videoCurrent_.get(), videoIncoming_.get()})
        if (d && cutDeck_.owner == d->name()) owner = d;
    const double t = audioSeconds - videoLeadSeconds();
    const auto next = owner ? upcomingCut(owner->map(), t) : std::nullopt;
    if (next && t < cutDeck_.cut.at && cutDeck_.cut.at - t <= kPreroll && sameCut(*next, cutDeck_.cut)) return;
    dropCutDeck();
}

static constexpr double kSeenToTheCut = 0.15;

VideoDeck* AudioEngine::followCuts(VideoDeck* owner, double audioSeconds) {
    if (!owner || owner->embedded() || owner->uri().empty()) { dropCutDeck(); return owner; }
    if (cutDeck_.deck && cutDeck_.owner != owner->name()) dropCutDeck();
    const SyncMap map = owner->map();
    const double t = audioSeconds - videoLeadSeconds();
    const bool clocked = cutClockOwner_ == owner->name() && t >= cutClockT_;
    const double was = cutClockT_;
    cutClockOwner_ = owner->name();
    cutClockT_ = t;
    if (cutDeck_.deck) {
        const SyncMap::Cut c = cutDeck_.cut;
        const auto still = map.nextCut(c.at - kSameCut);
        if (!still || !sameCut(*still, c)) {
            dropCutDeck();
        } else if (t < c.at) {
            cutDeck_.deck->frameAt(std::max(0.0, c.videoAt));
            return owner;
        } else {
            std::unique_ptr<VideoDeck>& slot = videoIncoming_.get() == owner ? videoIncoming_ : videoCurrent_;
            if (slot.get() != owner) { dropCutDeck(); return owner; }
            if (!cutDeck_.deck->hasFrame())
                std::fprintf(stderr, "[%9.1f] [video] cut deck %s not ready at the cut, holding\n", meloLogMs(),
                             cutDeck_.deck->name());
            std::fprintf(stderr, "[%9.1f] [video] cut at %.2f s: %s takes over from %s at video %.2f\n", meloLogMs(),
                         c.at, cutDeck_.deck->name(), owner->name(), c.videoAt);
            if (parkedOwner_ == owner->name()) parkedOwner_.clear();
            std::unique_ptr<VideoDeck> old = std::exchange(slot, std::move(cutDeck_.deck));
            cutDeck_ = {};
            cutStill_.reset();
            cutMixFrom_ = -1;
            cutClockOwner_ = slot->name();
            slot->start();
            old.reset();
            return slot.get();
        }
    }
    if (clocked)
        if (const auto passed = upcomingCut(map, was); passed && passed->at <= t
            && !(parkedOwner_ == owner->name() && std::abs(parkedAt_ - passed->at) < kSameCut)) {
            std::fprintf(stderr, "[%9.1f] [video] %s passed the cut at %.2f s with no deck, seeking\n", meloLogMs(),
                         owner->name(), passed->at);
            seekPicture(owner, audioSeconds);
            if (t - was < kSeenToTheCut) cutFallback_ = {owner->name(), nullptr, -1};
            return owner;
        }
    const auto next = upcomingCut(map, t);
    if (!next || next->at - t > kPreroll) return owner;
    if (parkedOwner_ == owner->name() && std::abs(parkedAt_ - next->at) < kSameCut) return owner;
    if (failedCutOwner_ == owner->name() && sameCut(failedCut_, *next)) return owner;
    QElapsedTimer built;
    built.start();
    auto deck = makeVideoDeck(QString::fromStdString(owner->uri()));
    const double ms = built.nsecsElapsed() / 1e6;
    deck->setMap(map);
    deck->seekTo(std::max(0.0, next->videoAt));
    std::fprintf(stderr, "[%9.1f] [video] cut deck %s built in %.1f ms, prerolls at video %.2f for the cut at %.2f s in %s\n",
                 meloLogMs(), deck->name(), ms, next->videoAt, next->at, owner->name());
    cutDeck_ = {std::move(deck), owner->name(), *next};
    cutStill_.reset();
    cutMixFrom_ = -1;
    return owner;
}

void AudioEngine::dissolveCut(VideoView& v, VideoDeck* owner, double audioSeconds) {
    if (!cutDeck_.deck || cutDeck_.owner != owner->name()) return;
    const SyncMap::Cut c = cutDeck_.cut;
    const double t = audioSeconds - videoLeadSeconds();
    if (t < c.at - kCutDissolve) return;
    if (auto f = cutDeck_.deck->frameAt(std::max(0.0, c.videoAt)); f && !f->behind) {
        if (!cutStill_ || cutStill_->pts != f->pts) cutStill_ = f->px;
        if (cutMixFrom_ < 0) cutMixFrom_ = t;
        v.incoming = cutStill_;
        v.mix = std::clamp((t - cutMixFrom_) / std::max(1e-3, c.at - cutMixFrom_), 0.0, 1.0);
        v.mixAt = t;
    }
}

void AudioEngine::blendFallback(VideoView& v, const VideoDeck* owner, const VideoFrame& shown, double audioSeconds) {
    if (cutFallback_.owner != owner->name()) return;
    if (shown.behind) {
        if (!cutFallback_.held) cutFallback_.held = shown.px;
        return;
    }
    if (!cutFallback_.held) { cutFallback_ = {}; return; }
    if (cutFallback_.from < 0) cutFallback_.from = audioSeconds;
    v.mix = 1.0 - std::clamp((audioSeconds - cutFallback_.from) / kCutDissolve, 0.0, 1.0);
    if (v.mix <= 0) { cutFallback_ = {}; return; }
    v.incoming = cutFallback_.held;
}

bool AudioEngine::applyVideoMap(const QString& trackId, const SyncMap& map) {
    return applyVideoMap(trackId, [&map](const SyncMap&) { return map; });
}

bool AudioEngine::applyVideoMap(const QString& trackId, const std::function<SyncMap(const SyncMap&)>& mapOf) {
    if (trackId.isEmpty()) return false;
    settleJoin();
    bool moved = false, found = false;
    const auto apply = [&](VideoDeck* v, SourceDeck* audio) {
        if (!v || v->embedded()) return;
        found = true;
        const SyncMap was = v->map();
        const SyncMap map = mapOf(was);
        if (was.toJson() == map.toJson()) return;
        const double pos = audio ? std::max(audio->positionSeconds(), 0.0) : 0.0;
        const auto before = videoPositionFor(pos, was);
        setOwnerMap(v, map);
        const auto after = videoPositionFor(pos, map);
        if (!audio || !before || !after || std::abs(*before - *after) >= 0.25) seekPicture(v, pos);
        moved = true;
    };
    if (currentTrack_ == trackId) apply(videoCurrent_.get(), current_.get());
    if (incomingTrack_ == trackId) apply(videoIncoming_.get(), incoming_.get());
    if (videoPendingTrack_ == trackId) apply(videoPending_.get(), nullptr);
    if (moved) emit seeked();
    return found;
}

void AudioEngine::setVideoOffset(const QString& trackId, double seconds) {
    if (trackId.isEmpty()) return;
    const bool found = applyVideoMap(trackId, SyncMap::single(seconds));
    std::fprintf(stderr, "[%9.1f] [video] audio delay for %s: %+.0f ms%s\n", meloLogMs(), qPrintable(trackId),
                 seconds * 1000, found ? "" : " (no deck)");
}

void AudioEngine::setVideoMap(const QString& trackId, const SyncMap& map) {
    if (trackId.isEmpty()) return;
    const bool found = applyVideoMap(trackId, map);
    std::fprintf(stderr, "[%9.1f] [video] map for %s: %d segments%s\n", meloLogMs(), qPrintable(trackId),
                 int(map.segments().size()), found ? "" : " (no deck)");
}

void AudioEngine::shiftVideoMap(const QString& trackId, double deltaSeconds) {
    if (trackId.isEmpty()) return;
    const bool found = applyVideoMap(trackId, [deltaSeconds](const SyncMap& was) {
        std::vector<SyncSegment> segs = was.segments();
        for (SyncSegment& g : segs) g.videoAt += deltaSeconds;
        return SyncMap(std::move(segs));
    });
    std::fprintf(stderr, "[%9.1f] [video] audio delay for %s moves its map %+.0f ms%s\n", meloLogMs(), qPrintable(trackId),
                 deltaSeconds * 1000, found ? "" : " (no deck)");
}

void AudioEngine::changeVideoDelay(const QString& trackId, int ms, int previousMs) {
    if (videoMapOf(trackId).empty()) setVideoOffset(trackId, ms / 1000.0);
    else shiftVideoMap(trackId, (ms - previousMs) / 1000.0);
}

SyncMap AudioEngine::videoMapOf(const QString& trackId) const {
    if (trackId.isEmpty()) return {};
    for (const auto& [track, v] : {std::pair{currentTrack_, videoCurrent_.get()}, std::pair{incomingTrack_, videoIncoming_.get()},
                                   std::pair{videoPendingTrack_, videoPending_.get()}})
        if (track == trackId && v && !v->embedded()) return v->map();
    return {};
}

SyncMap AudioEngine::videoMap() const {
    const VideoDeck* v = incoming_ ? videoOf(incoming_.get(), videoIncoming_) : videoOf(current_.get(), videoCurrent_);
    return v ? v->map() : SyncMap();
}

QString AudioEngine::videoDeckName() const {
    const VideoDeck* v = incoming_ ? videoOf(incoming_.get(), videoIncoming_) : videoOf(current_.get(), videoCurrent_);
    return v ? QString::fromLatin1(v->name()) : QString();
}

VideoView AudioEngine::videoView() {
    settleJoin();
    dropFailedVideoDecks();
    VideoView v;
    v.trackId = incoming_ ? incomingTrack_ : currentTrack_;
    VideoDeck* cur = videoOf(current_.get(), videoCurrent_);
    VideoDeck* inc = videoOf(incoming_.get(), videoIncoming_);
    if (!cur && !inc) { clearHold(); dropCutDeck(); return v; }
    if (incoming_) {
        const double at = position();
        if (inc) {
            inc = followCuts(inc, at);
            const auto vt = videoPositionFor(at, inc->map());
            if (!vt) { showGap(inc, at); v.uncovered = true; dissolveOutgoing_ = false; return v; }
            if (auto f = inc->frameAt(*vt)) {
                if (f->behind && gapOwner_ == inc->name()) { v.uncovered = true; dissolveOutgoing_ = false; return v; }
                gapOwner_.clear();
                v.incoming = f->px;
            } else if (gapOwner_ == inc->name()) { v.uncovered = true; dissolveOutgoing_ = false; return v; }
        }
        std::optional<double> outAt;
        if (dissolveOutgoing_ && cur && current_) {
            outAt = videoPositionFor(current_->positionSeconds(), cur->map());
            if (outAt)
                if (auto f = cur->frameAt(*outAt)) v.main = f->px;
        }
        if (!v.incoming) {
            if (v.main && inc) v.trackId = currentTrack_;
            else {
                v.main.reset();
                if (!inc || !outAt) dissolveOutgoing_ = false;
            }
            return v;
        }
        const double f = fadeProgress();
        if (dissolveFrom_ < 0) dissolveFrom_ = f;
        v.mix = std::clamp((f - dissolveFrom_) / std::max(1e-3, 1 - dissolveFrom_), 0.0, 1.0);
        if (!v.main) { v.main = v.incoming; v.incoming = nullptr; v.mix = 0; }
        notePicture(v, inc, !v.incoming || v.mix >= 1);
        if (!v.incoming && v.main) dissolveCut(v, inc, at);
        return v;
    }
    const double at = copyCutHeld() ? copyCutAt_ : current_ ? current_->positionSeconds() : 0.0;
    if (cur && current_) {
        cur = followCuts(cur, at);
        const auto vt = videoPositionFor(at, cur->map());
        if (!vt) {
            showGap(cur, at);
            lastMainPixels_.reset();
            v.uncovered = true;
            return v;
        }
        if (auto f = cur->frameAt(*vt)) {
            if (f->behind && gapOwner_ == cur->name()) { v.uncovered = true; return v; }
            gapOwner_.clear();
            v.main = f->px;
            v.behind = f->behind;
            blendFallback(v, cur, *f, at);
        } else if (gapOwner_ == cur->name()) {
            v.uncovered = true;
            return v;
        }
    }
    if (v.main) notePicture(v, cur, true);
    if (v.main) dissolveCut(v, cur, at);
    if (v.main) { lastMainPixels_ = v.main; lastMainTrack_ = v.trackId; }
    else if (lastMainTrack_ == v.trackId && lastMainPixels_) { v.main = lastMainPixels_; v.behind = true; }
    return v;
}

void AudioEngine::startPictureClock(const VideoDeck* prepared) {
    pictureClock_ = {meloLogMs(), false, false, prepared};
}

void AudioEngine::notePicture(const VideoView& v, const VideoDeck* deck, bool full) {
    PictureClock& c = pictureClock_;
    if (c.full || !deck) return;
    const double ms = meloLogMs() - c.switchMs;
    const char* how = deck == c.prepared ? "prepared" : deck->embedded() ? "in the stream" : "asked";
    if (!c.first) {
        c.first = true;
        std::fprintf(stderr, "[%9.1f] [video] first picture of %s %.0f ms after the switch (%s, %s%s)\n",
                     meloLogMs(), qPrintable(v.trackId), ms, deck->name(), how, full ? "" : ", dissolving in");
    }
    if (full) {
        c.full = true;
        if (ms > 0) std::fprintf(stderr, "[%9.1f] [video] %s's picture covers the view %.0f ms after the switch\n",
                                 meloLogMs(), qPrintable(v.trackId), ms);
    }
}

void AudioEngine::setMasterVolume(double v) {
    const double vol = std::clamp(v, 0.0, 1.0);
    const double gain = vol * vol * vol;
    const double was = masterGain_;
    masterGain_ = gain;
    const qint64 now = qint64(meloLogMs());
    sentGains_.erase(std::remove_if(sentGains_.begin(), sentGains_.end(),
                                    [now](const auto& s) { return now - s.second > 2000; }), sentGains_.end());
    sentGains_.emplace_back(gain, now);
    sentGains_.emplace_back(was, now);
#ifdef MELO_PIPEWIRE_VOLUME
    if (pwVolume_ && sinkVol_ && sinkVol_ == audibleReal_ && pwVolume_->set(gain)) {}
    else
#endif
    if (softRamp_) softRamp_->set(gain);
    else if (sinkVol_) g_object_set(sinkVol_, "volume", gain, nullptr);
    if (vizVol_) g_object_set(vizVol_, "volume", gain, nullptr);
    followNeutral();
}

void AudioEngine::onOutsideVolume(double gain) {
    const double v = std::cbrt(std::max(gain, 0.0));
    const auto echoes = [v](double g) { return std::abs(std::cbrt(g) - v) < 0.002; };
    if (echoes(masterGain_)) return;
    const qint64 now = qint64(meloLogMs());
    for (const auto& s : sentGains_)
        if (now - s.second <= 2000 && echoes(s.first)) return;
    masterGain_ = gain;
    if (vizVol_) g_object_set(vizVol_, "volume", gain, nullptr);
    notePathChange();
    std::fprintf(stderr, "[%9.1f] [audio] stream volume set outside melo: %.0f%%\n", meloLogMs(), v * 100);
    emit volumeChangedOutside(std::min(v, 1.0));
}

void AudioEngine::setEqBand(int band, double db) {
    if (band < 0 || band > 9 || !std::isfinite(db)) return;
    eqBands_[band] = std::clamp(db, -24.0, 12.0);
    followNeutral();
    if (!eq_) return;
    char prop[8];
    std::snprintf(prop, sizeof(prop), "band%d", band);
    g_object_set(eq_, prop, eqBands_[band], nullptr);
}

void AudioEngine::setPreamp(double db) {
    if (!std::isfinite(db)) return;
    preampDb_ = std::clamp(db, -12.0, 12.0);
    followNeutral();
    if (preampEl_) g_object_set(preampEl_, "volume", dbToLinearGain(preampDb_), nullptr);
}

void AudioEngine::setParametric(const PeqPreset& preset, bool on) {
    bool finite = std::isfinite(preset.preampDb);
    for (const PeqBand& b : preset.bands) finite = finite && std::isfinite(b.freq) && std::isfinite(b.q) && std::isfinite(b.gainDb);
    if (on && !finite) return;
    if (finite) parametric_ = preset;
    parametricOn_ = on;
    followNeutral();
    if (peq_) meloParametricSet(peq_, parametric_, parametricOn_);
}

void AudioEngine::setCrossfeed(int level) {
    crossfeed_ = std::clamp(level, 0, 3);
    followNeutral();
    if (xfeed_) g_object_set(xfeed_, "level", crossfeed_, nullptr);
}

std::array<double, 10> AudioEngine::eqBandGains() const {
    std::array<double, 10> gains = {0,0,0,0,0,0,0,0,0,0};
    if (!eq_) return gains;
    for (int i = 0; i < 10; ++i) {
        char prop[8];
        std::snprintf(prop, sizeof(prop), "band%d", i);
        g_object_get(eq_, prop, &gains[i], nullptr);
    }
    return gains;
}

double AudioEngine::preampLinearGain() const {
    if (!preampEl_) return -1;
    gdouble gain = -1;
    g_object_get(preampEl_, "volume", &gain, nullptr);
    return gain;
}

void AudioEngine::setBalance(double v) {
    if (!std::isfinite(v)) return;
    balance_ = std::clamp(v, -1.0, 1.0);
    followNeutral();
    if (pan_) g_object_set(pan_, "panorama", static_cast<gfloat>(balance_), nullptr);
}

bool AudioEngine::seekPending() const {
    if (incoming_ && incoming_.get() == replacing_) return true;
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d && d->seekPending();
}

double AudioEngine::position() const {
    if (drainLoad_) return drainLoad_->startAt;
    if (copyCutHeld()) return copyCutAt_;
    if (incoming_ && incoming_.get() == replacing_) return pendingIncomingSeek_;
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    if (!d) return -1;
    const double p = d->positionSeconds();
    if (switchFloor_ >= 0 && d == switchedIn_ && p >= 0 && p < switchFloor_ && switchFloor_ - p < 0.1) return switchFloor_;
    if (p >= 0 || d != switchedIn_) switchFloor_ = -1;
    return p;
}

void AudioEngine::forgetReplacement() {
    replacing_ = replacement_ = stallReported_ = nullptr;
}

void AudioEngine::watchStuckSeeks() {
    settleJoin();
    if (replacement_ && replacement_ != replacing_ && replacement_ == incoming_.get()
        && !incoming_->seekPending())
        replacement_ = nullptr;
    if (replacement_ && replacement_ != replacing_ && replacement_ == current_.get()
        && !current_->seekPending())
        replacement_ = nullptr;
    if (replacing_ && replacing_ == incoming_.get()
        && meloLogMs() - replaceStartedMs_ >= seekTimeoutMs_) {
        reportStalled(incoming_.get(), meloLogMs() - replaceStartedMs_);
        return;
    }
    if (incoming_) {
        if (incoming_.get() != replacing_ && incoming_->seekWaitedMs() >= seekTimeoutMs_)
            replaceStuckDeck(true);
        return;
    }
    if (current_ && current_->seekWaitedMs() >= seekTimeoutMs_) replaceStuckDeck(false);
}

void AudioEngine::reportStalled(SourceDeck* d, double waitedMs) {
    if (d == stallReported_) return;
    std::fprintf(stderr, "[%9.1f] [%s] replacement has no data after %.1f s; stream stalled\n",
                 meloLogMs(), GST_OBJECT_NAME(d->bin()), waitedMs / 1000.0);
    replacing_ = replacement_ = nullptr;
    stallReported_ = d;
    QMetaObject::invokeMethod(this, [this] { emit pipelineError(QStringLiteral("stream stalled")); },
                              Qt::QueuedConnection);
}

void AudioEngine::replaceStuckDeck(bool isIncoming) {
    SourceDeck* stuck = isIncoming ? incoming_.get() : current_.get();
    const double waited = stuck->seekWaitedMs();
    if (stuck == replacement_) { reportStalled(stuck, waited); return; }
    if (stuck == stallReported_) return;
    const double target = std::max(0.0, stuck->requestedSeek());
    std::fprintf(stderr, "[%9.1f] [%s] seek to %.2f s has no data after %.1f s; replacing the deck\n",
                 meloLogMs(), GST_OBJECT_NAME(stuck->bin()), target, waited / 1000.0);
    replaceDuration_ = stuck->durationSeconds();
    disarmNext();
    auto deck = makeDeck(QString::fromStdString(stuck->uri()), true,
                         QString::fromStdString(stuck->owner()), QString::fromStdString(stuck->copy()));
    deck->setVolume(0.0);
    deck->setGain(stuck->gain());
    SourceDeck* raw = deck.get();
    fadeTimer_.stop();
    fadeFrozen_ = false;
    double from = 0;
    if (isIncoming) {
        from = incoming_->fadeProgress();
        if (current_) current_->holdFade();
        retiring_.push_back(std::move(incoming_));
        incoming_ = std::move(deck);
    } else {
        incoming_ = std::move(deck);
        incomingTrack_ = currentTrack_;
        incomingGainDb_ = currentGainDb_;
        videoIncoming_ = std::move(videoCurrent_);
        dissolveOutgoing_ = false;
        fadeSeconds_ = 0.3;
    }
    pendingIncomingSeek_ = target;
    pendingIncomingStart_ = false;
    replacing_ = replacement_ = raw;
    followNeutral();
    replaceStartedMs_ = meloLogMs();
    formatOwner_ = raw;
    incoming_->onFirstBuffer([this, raw, from] {
        noteSource(raw);
        QMetaObject::invokeMethod(this, [this, raw, from] {
            if (incoming_.get() != raw || replacing_ != raw) return;
            replacing_ = nullptr;
            if (pendingIncomingSeek_ >= 0) {
                incoming_->seekTo(pendingIncomingSeek_, pendingIncomingStart_);
                pendingIncomingSeek_ = -1;
            }
            incoming_->startFade(true, fadeSeconds_, from);
            if (current_) current_->startFade(false, fadeSeconds_, from);
            fadeInDoneMs_ = -1;
            if (paused_) fadeFrozen_ = true;
            else fadeTimer_.start();
        }, Qt::QueuedConnection);
    });
    incoming_->syncState();
}
void AudioEngine::watchStall(double pos) {
    if (std::abs(pos - stallPos_) > 0.01) {
        if (stallTicks_ >= 12)
            std::fprintf(stderr, "[%9.1f] [stall] moving again at %.2f s\n", meloLogMs(), pos);
        stallPos_ = pos;
        stallTicks_ = 0;
        return;
    }
    if (++stallTicks_ == 12) logStall();
}

void AudioEngine::logStall() const {
    const auto state = [](GstElement* e) {
        if (!e) return std::string("none");
        GstState cur = GST_STATE_VOID_PENDING, pend = GST_STATE_VOID_PENDING;
        const GstStateChangeReturn r = gst_element_get_state(e, &cur, &pend, 0);
        std::string s = gst_element_state_get_name(cur);
        if (pend != GST_STATE_VOID_PENDING) s += std::string("→") + gst_element_state_get_name(pend);
        if (r == GST_STATE_CHANGE_ASYNC) s += " (async)";
        if (r == GST_STATE_CHANGE_FAILURE) s += " (failed)";
        return s;
    };
    std::fprintf(stderr, "[%9.1f] [stall] position %.2f s still for 3 s; pipeline %s, sink %s, mixer at %.2f s%s\n",
                 meloLogMs(), stallPos_, state(pipeline_).c_str(), state(audibleSink_).c_str(),
                 mixerPositionSeconds(), pipelineErrored_ ? ", errored" : "");
    const auto deck = [&](const char* role, const SourceDeck* d) {
        if (d) std::fprintf(stderr, "[%9.1f] [stall]   %s %s: %s, at %.2f s\n", meloLogMs(), role, GST_OBJECT_NAME(d->bin()),
                            state(d->bin()).c_str(), d->positionSeconds());
    };
    deck("current", current_.get());
    deck("incoming", incoming_.get());
    for (const auto& r : retiring_) deck("retiring", r.get());
    if (!mixer_) return;
    GST_OBJECT_LOCK(mixer_);
    for (GList* l = GST_ELEMENT(mixer_)->sinkpads; l; l = l->next) {
        GstAggregatorPad* p = GST_AGGREGATOR_PAD(l->data);
        GstPad* peer = gst_pad_get_peer(GST_PAD(p));
        GstObject* from = peer ? gst_object_get_parent(GST_OBJECT(peer)) : nullptr;
        std::fprintf(stderr, "[%9.1f] [stall]   mixer %s from %s: %s%s\n", meloLogMs(), GST_OBJECT_NAME(p),
                     from ? GST_OBJECT_NAME(from) : "nothing",
                     gst_aggregator_pad_has_buffer(p) ? "buffer waiting" : "no buffer",
                     gst_aggregator_pad_is_eos(p) ? ", eos" : "");
        if (from) gst_object_unref(from);
        if (peer) gst_object_unref(peer);
    }
    GST_OBJECT_UNLOCK(mixer_);
}

double AudioEngine::mixerPositionSeconds() const {
    gint64 pos = 0;
    if (mixer_ && gst_element_query_position(mixer_, GST_FORMAT_TIME, &pos))
        return double(pos) / GST_SECOND;
    return -1;
}
double AudioEngine::duration() const {
    if (drainLoad_) return -1;
    if (copyCutHeld() && copyCutDuration_ > 0) return copyCutDuration_;
    if (incoming_ && incoming_.get() == replacing_) return replaceDuration_;
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d ? d->durationSeconds() : -1;
}

GstFlowReturn AudioEngine::onNewSample(GstAppSink* sink, gpointer user) {
    auto* self = static_cast<AudioEngine*>(user);
    GstSample* sample = gst_app_sink_pull_sample(sink);
    if (!sample) return GST_FLOW_OK;
    GstBuffer* buf = gst_sample_get_buffer(sample);
    GstMapInfo map;
    if (buf && gst_buffer_map(buf, &map, GST_MAP_READ)) {
        const float* f = reinterpret_cast<const float*>(map.data);
        const std::size_t n = map.size / sizeof(float);
        self->vizQueue_.push(f, n);
        SpectrumSource::feed(f, n);
        gst_buffer_unmap(buf, &map);
    }
    gst_sample_unref(sample);
    return GST_FLOW_OK;
}


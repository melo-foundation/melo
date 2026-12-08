#include "AudioEngine.h"
#include "SourceDeck.h"
#include "PcmQueue.h"
#include "SpectrumSource.h"
#include "VideoCodecs.h"
#include "VideoDeck.h"
#ifdef MELO_PIPEWIRE_VOLUME
#include "PipeWireVolume.h"
#endif

#include <gst/audio/streamvolume.h>
#include <gst/base/gstaggregator.h>
#include <gst/audio/gstaudiobasesink.h>
#include <gst/audio/gstaudioclock.h>
#include <gst/base/gstbasesink.h>
#include "../core/LogClock.h"

#include <QThread>
#include <QUrl>
#include <algorithm>
#include <cmath>
#include <memory>
#include <cstdio>
#include <utility>

// The platform's own output carries master volume and paces the stream itself (sync off).
// Its buffer is what every EQ, balance and seek waits behind: wasapi2sink sizes it from
// buffer-time only with patches/gst-plugins-bad-*-wasapi2-buffer-time.patch (500 ms without).
#ifdef Q_OS_WIN
static constexpr const char* kPlatformSink = "wasapi2sink";
static constexpr gint64 kSinkBufferUs = 100000;
#else
static constexpr const char* kPlatformSink = "pulsesink";
static constexpr gint64 kSinkBufferUs = 80000;
#endif
static constexpr gint64 kSinkLatencyUs = 20000;
static constexpr const char* kOutputTag = "main";   // the platform sink's melo.output
static std::string factoryOf(GstElement* e);
static void tunePlatformSink(GstElement* e);

AudioEngine::AudioEngine(PcmQueue& vizQueue, QObject* parent)
    : QObject(parent), vizQueue_(vizQueue) {
    buildPipeline();
    videoCodecs_ = videoCodecPreference([](const char* f) {
        GstElementFactory* e = gst_element_factory_find(f);
        if (e) gst_object_unref(e);
        return e != nullptr;
    });

    posTimer_.setInterval(250);
    connect(&posTimer_, &QTimer::timeout, this, [this] {
        // The INCOMING deck owns the display as soon as a crossfade begins:
        // progress tracks the new song, not the fading one.
        watchStuckSeeks();
        SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
        if (!d || paused_) { stallTicks_ = 0; return; }
        const double pos = position();
        if (!currentEnded_) watchStall(pos);   // a track that ended stands still
        watchVideo();
        sampleOutputLead();
        emit positionTick(pos, duration());
    });
    posTimer_.start();

    fadeTimer_.setInterval(50);
    connect(&fadeTimer_, &QTimer::timeout, this, &AudioEngine::onFadeTick);
}

AudioEngine::~AudioEngine() {
    if (sinkVol_) g_signal_handlers_disconnect_by_data(sinkVol_, this);
    if (swapProbe_) gst_pad_remove_probe(swapPad_, swapProbe_);
    if (idleProbe_ && !idleFired_) gst_pad_remove_probe(swapPad_, idleProbe_);
    if (swapPad_) gst_object_unref(swapPad_);
    if (pendingSink_) {
        gst_element_set_state(pendingSink_, GST_STATE_NULL);
        gst_object_unref(pendingSink_);
    }
    if (pipeline_) {
        gst_element_set_state(pipeline_, GST_STATE_NULL);
        videoCurrent_.reset();
        videoIncoming_.reset();
        videoPending_.reset();
        current_.reset();
        incoming_.reset();
        retiring_.clear();
        for (GstElement* e : {audioQueue_, audibleSink_, audibleReal_, appsink_})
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
    // Audio-branch queue capped at 40ms: with default limits it buffers a full
    // SECOND of decoded audio after the control elements, so master volume, EQ
    // and crossfade envelopes would be heard ~1s late (and the visualizer tap
    // would run ~1s ahead of the speakers). 40ms is plenty to decouple the tee.
    const bool fakeSink = qEnvironmentVariableIsSet("MELO_FAKE_SINK");   // headless tests
    // Master volume is applied at the sink (PulseAudio's or WASAPI's stream volume),
    // which affects what is playing now with no buffer latency; the viz branch has
    // its own volume element so the visualizer still scales. A small sink
    // buffer keeps the EQ responsive. Balance sits after the EQ, upstream of
    // the tee and under master volume. audiopanorama (gst-plugins-good) is
    // optional: without it the stage is omitted and setBalance() no-ops.
    GstElementFactory* panFactory = gst_element_factory_find("audiopanorama");
    // method=simple (the enum nick, never the raw 1): Winamp's balance knob just
    // attenuates the opposite channel. The default, psychoacoustic, keeps
    // perceived loudness by cross-mixing — a different control wearing the same
    // name, and not what a Winamp balance slider at ±1 is expected to do.
    const QString panStage = panFactory ? QStringLiteral("audiopanorama name=pan method=simple ! ")
                                        : QString();
    if (panFactory) gst_object_unref(panFactory);
    else std::fprintf(stderr, "[%9.1f] [audio] audiopanorama unavailable — balance disabled\n", meloLogMs());
    const auto build = [&err, &panStage](const QString& sink) {
        g_clear_error(&err);
        return gst_parse_launch(QStringLiteral(
            "audiomixer name=mix ! volume name=preamp ! equalizer-10bands name=eq ! %2tee name=t "
            "t. ! queue name=aq max-size-time=40000000 max-size-buffers=0 max-size-bytes=0 "
            "   ! audioconvert ! audioresample ! %1 "
            "t. ! queue leaky=downstream max-size-time=200000000 "
            "   ! volume name=vizvol ! appsink name=viz")
            .arg(sink, panStage).toUtf8().constData(), &err);
    };
    // sync=false: the device paces consumption. The mixer's output position
    // is the only timeline; it freezes across network stalls and every deck
    // pins to it, so a stall costs only the stall (no seek resuming past its
    // target, no silence between a frozen mixer and clock-pinned data).
    // Can this sink open the device? gst_parse_launch succeeds whenever the
    // plugin is installed, and pulsesink reaches the server only at READY; on
    // an ALSA-only box every track would bus-error and auto-advance would stop
    // after three. So the platform sink is taken to READY once, here, while the
    // autoaudiosink fallback can still be chosen.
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

    // Tests: MELO_FAKE_SINK_CAPS pins the fake device to one format, as a WASAPI mix
    // format does; MELO_FAKE_SINK_FAILS makes it refuse to start.
    const QString fakeCaps = qEnvironmentVariable("MELO_FAKE_SINK_CAPS");
    QString fakeSinkDesc = fakeCaps.isEmpty()
        ? QStringLiteral("volume name=fbvol ! fakesink name=fsink sync=true")
        : QStringLiteral("volume name=fbvol ! audioconvert ! capsfilter caps=\"%1\" ! fakesink name=fsink sync=true").arg(fakeCaps);
    if (qEnvironmentVariableIsSet("MELO_FAKE_SINK_FAILS")) fakeSinkDesc += QStringLiteral(" state-error=ready-to-paused");
    pipeline_ = (fakeSink || platformUsable)
        ? build(fakeSink ? fakeSinkDesc
                         : QStringLiteral("%1 name=asink sync=false buffer-time=%2 latency-time=%3")
                               .arg(QLatin1String(kPlatformSink)).arg(kSinkBufferUs).arg(kSinkLatencyUs))
        : nullptr;
    // Fallback keeps a volume element in the audio branch (buffered but correct).
    // A WASAPI shared-mode device takes only its mix format (Sonar: 8 ch, 96 kHz);
    // the convert after the volume reaches formats volume lacks, such as S24_32LE.
    if (!pipeline_ && !fakeSink)
        pipeline_ = build("volume name=fbvol ! audioconvert ! autoaudiosink name=autosink");
    defaultSink_ = fakeSink ? DefaultSink::Fake : platformUsable ? DefaultSink::Platform : DefaultSink::Auto;
    if (!pipeline_) {
        std::fprintf(stderr, "[%9.1f] [audio] pipeline build failed: %s\n", meloLogMs(), err ? err->message : "?");
        return;
    }
    mixer_    = gst_bin_get_by_name(GST_BIN(pipeline_), "mix");
    // The output stream never ends: a track's EOS still in the 40 ms audio queue
    // reaches the sink after the next track's data and stops the sink and the mixer.
    if (GstPad* mixSrc = gst_element_get_static_pad(mixer_, "src")) {
        // A mixer that has ended plays nothing fed to it later: the next load or seek rebuilds.
        gst_pad_add_probe(mixSrc, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
                if (!ev || GST_EVENT_TYPE(ev) != GST_EVENT_EOS) return GST_PAD_PROBE_OK;
                static_cast<AudioEngine*>(self)->mixerEnded_.store(true);
                return GST_PAD_PROBE_DROP;
            }, this, nullptr);
        // the mixer's second buffer after a cut is the new track's: the first may have been
        // mixed before the old deck came off (1 test run in 50 heard it)
        gst_pad_add_probe(mixSrc, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                auto* e = static_cast<AudioEngine*>(self);
                const GstClockTime pts = GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
                guint64 none = GST_CLOCK_TIME_NONE;
                if (e->tailCut_ && GST_CLOCK_TIME_IS_VALID(pts) && !e->tailCutSkip_.exchange(false))
                    e->tailCutFrom_.compare_exchange_strong(none, pts);
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_object_unref(mixSrc);
    }
    preampEl_ = gst_bin_get_by_name(GST_BIN(pipeline_), "preamp");
    eq_       = gst_bin_get_by_name(GST_BIN(pipeline_), "eq");
    pan_      = gst_bin_get_by_name(GST_BIN(pipeline_), "pan");
    vizVol_   = gst_bin_get_by_name(GST_BIN(pipeline_), "vizvol");
    // Re-apply the stored state so a rebuild keeps the user's settings.
    if (pan_) setBalance(balance_);
    if (preampEl_) setPreamp(preampDb_);
    for (int i = 0; i < 10; ++i) setEqBand(i, eqBands_[i]);
    // Audible volume by NAME — never by interface: the viz branch's plain
    // volume element ALSO implements GstStreamVolume and an interface lookup
    // can return it (volume then never reaches the sink; full blast).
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
    // sync=FALSE: deliver as decoded (tee realtime-paced by audio branch).
    // async=FALSE: a tap must NOT gate preroll — async deadlocks pause.
    g_object_set(appsink_, "sync", FALSE, "async", FALSE, "max-buffers", 10, "drop", TRUE, nullptr);

    GstAppSinkCallbacks cbs = {};
    cbs.new_preroll = [](GstAppSink* s, gpointer) -> GstFlowReturn {
        GstSample* smp = gst_app_sink_pull_preroll(s);
        if (smp) gst_sample_unref(smp);
        return GST_FLOW_OK;
    };
    cbs.new_sample = &AudioEngine::onNewSample;
    gst_app_sink_set_callbacks(GST_APP_SINK(appsink_), &cbs, this, nullptr);

    // Handed to Qt's event loop, not a GLib bus watch: Qt on Windows never runs
    // the default GLib context, so a watch there is never dispatched.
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

// A set from this thread is melo's own and is not read back: pulsesink's getter waits
// on the server. The server's changes notify from the streaming thread, which reads.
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

// The tail-cut probe sits on whatever element is the audible sink now. The lead probe
// keeps the start of the latest buffer in: the ones before it are in the sink.
void AudioEngine::watchSink() {
    sinkInNs_ = -1;
    if (GstPad* in = audibleSink_ ? gst_element_get_static_pad(audibleSink_, "sink") : nullptr) {
        gst_pad_add_probe(in, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad* pad, GstPadProbeInfo* info, gpointer self) {
                GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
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
                // what the old track wrote before this buffer is still in the server
                e->clearSinkBuffer();
                if (from == GST_CLOCK_TIME_NONE || !GST_CLOCK_TIME_IS_VALID(pts) || pts < from)
                    return GST_PAD_PROBE_DROP;
                e->tailCut_ = false;
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        gst_object_unref(in);
    }
}

// The element that really plays: autoaudiosink's child, else the sink itself.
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

// Any copy of the platform sink buffers as the one built with the pipeline; on PipeWire
// the tag finds its stream for PipeWireVolume.
static void tunePlatformSink(GstElement* e) {
    if (factoryOf(e) != kPlatformSink) return;
    g_object_set(e, "sync", FALSE, "buffer-time", kSinkBufferUs, "latency-time", kSinkLatencyUs, nullptr);
#ifdef MELO_PIPEWIRE_VOLUME
    GstStructure* props = gst_structure_new("props", PipeWireVolume::kTagKey, G_TYPE_STRING, kOutputTag, nullptr);
    g_object_set(e, "stream-properties", props, nullptr);
    gst_structure_free(props);
#endif
}

// Once per device and format: which sink plays and what it takes.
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

// Pipeline in NULL: the failed sink makes way for the next platform sink that opens.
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

// Takes `next`'s ref. The old sink leaves the pipeline; a sink that carried the
// stream volume hands it on, at the slider's level.
void AudioEngine::installSink(GstElement* upstream, GstElement* next) {
    const bool hadVolume = sinkVol_ && sinkVol_ == audibleReal_;
    gst_element_unlink(upstream, audibleSink_);
    gst_element_set_state(audibleSink_, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(pipeline_), audibleSink_);
    if (hadVolume) {
        g_signal_handlers_disconnect_by_data(sinkVol_, this);
        gst_object_unref(sinkVol_);
        sinkVol_ = nullptr;
    }
    gst_object_unref(audibleSink_);
    audibleSink_ = next;
    if (audibleReal_) gst_object_unref(audibleReal_);
    audibleReal_ = realSink(next);
    lead_.reset();   // a new device has its own lead
    leadLoggedMs_ = -1;
    gst_bin_add(GST_BIN(pipeline_), next);
    if (!gst_element_link(upstream, next))
        std::fprintf(stderr, "[%9.1f] [audio] %s would not link to the output branch\n", meloLogMs(),
                     factoryOf(next).c_str());
    if (hadVolume && audibleReal_ && GST_IS_STREAM_VOLUME(audibleReal_)) {
        sinkVol_ = GST_ELEMENT(gst_object_ref(audibleReal_));
        connectVolumeNotify();
    }
    setMasterVolume(masterVolume());
    sinkLogged_.clear();
    sinkStarted_ = false;
    watchSink();
}

// A fresh copy of the sink the pipeline was built with: it follows the system's default device.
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
    if (device && defaultSink_ != DefaultSink::Fake) return device;   // still floating
    if (device) gst_object_unref(gst_object_ref_sink(device));
    return makeDefaultSink();
}

// A sink joining a running pipeline does not wait to preroll, or the pipeline
// loses its state; autoaudiosink's child is the one that waits.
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
    // the same buffering as the sink built with the pipeline
    tunePlatformSink(next);
    // a chosen device that goes away mid-track is replaced by the system default, not an error
    if (sink && hasProperty(next, "continue-on-error")) g_object_set(next, "continue-on-error", TRUE, nullptr);
    const std::string factory = factoryOf(next);
    // The branch is negotiated for the old device; the convert takes that format and
    // makes the new device's, so the sink can change between two buffers.
    {
        GstElement* bin = gst_bin_new(nullptr);
        GstElement* conv = gst_element_factory_make("audioconvert", nullptr);
        GstElement* res = gst_element_factory_make("audioresample", nullptr);
        gst_bin_add_many(GST_BIN(bin), conv, res, next, nullptr);   // the bin takes a ref of next
        gst_object_unref(next);
        gst_element_link_many(conv, res, next, nullptr);
        GstPad* in = gst_element_get_static_pad(conv, "sink");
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
    // a newer choice replaces one still waiting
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
        // Data that arrives waits in the blocking probe; the idle probe says no push is
        // under way. Either one means the sink can be pulled out from under nothing.
        swapProbe_ = gst_pad_add_probe(swapPad_, GST_PAD_PROBE_TYPE_BLOCK_DOWNSTREAM,
            [](GstPad*, GstPadProbeInfo*, gpointer self) {
                markSwapReady(static_cast<AudioEngine*>(self));
                return GST_PAD_PROBE_OK;
            }, this, nullptr);
        idleProbe_ = gst_pad_add_probe(swapPad_, GST_PAD_PROBE_TYPE_IDLE,
            [](GstPad*, GstPadProbeInfo* info, gpointer self) {
                // an idle probe also sees passing data: only idle counts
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

// Any thread: the branch into the sink is between buffers.
void AudioEngine::markSwapReady(AudioEngine* e) {
    if (e->swapReady_.exchange(true)) return;
    if (QThread::currentThread() != e->thread())
        QMetaObject::invokeMethod(e, [e] { e->finishOutputSwap(); }, Qt::QueuedConnection);
}

// Main thread, with the output branch blocked between buffers.
void AudioEngine::finishOutputSwap() {
    if (!swapProbe_ || !swapReady_) return;
    GstElement* next = pendingSink_;
    pendingSink_ = nullptr;
    bool newClock = false;
    if (next) {
        // the pipeline's clock leaves with a sink that provided it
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
        // the new device may take another format: the branch renegotiates on its next buffer
        gst_pad_send_event(swapPad_, gst_event_new_reconfigure());
    }
    if (!idleFired_) gst_pad_remove_probe(swapPad_, idleProbe_);
    idleProbe_ = 0;
    gst_pad_remove_probe(swapPad_, swapProbe_);
    swapProbe_ = 0;
    swapReady_ = false;
    gst_object_unref(swapPad_);
    swapPad_ = nullptr;
    if (newClock && !paused_) {
        GstState st = GST_STATE_NULL;
        gst_element_get_state(pipeline_, &st, nullptr, 0);
        // PAUSED and back picks the new sink's clock
        if (st == GST_STATE_PLAYING) {
            gst_element_set_state(pipeline_, GST_STATE_PAUSED);
            gst_element_set_state(pipeline_, GST_STATE_PLAYING);
        }
    }
}

// Main thread, queued from the bus's sync handler.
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
    // logged only: what the sound server and the sink say besides errors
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
    // the pipeline's and the audible sink's only; every element posts one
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

// Only an error from the current deck or a shared element is the playing
// track's. One from the incoming deck drops that deck and still reports, since
// the coordinator already shows the incoming track; one from a retiring or
// torn-down deck is logged and dropped.
void AudioEngine::handleBusError(GstObject* src, const QString& message) {
    if (fromSink(src) && !sinkStarted_ && !swapSinkPending_) {
        GstElement* real = realSink(audibleSink_);
        const std::string f = factoryOf(real);
        if (real) gst_object_unref(real);
        std::fprintf(stderr, "[%9.1f] [audio] sink failed to start: %s: %s\n", meloLogMs(), f.c_str(),
                     message.toUtf8().constData());
        failedSinks_.insert(QByteArray::fromStdString(f));
        swapSinkPending_ = true;   // the next track's NULL reset swaps it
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
    if (!messageIsFromCurrentDeck(src)) {
        if (inDeck(incoming_.get())) {
            std::fprintf(stderr, "[%9.1f] [bus] error is the incoming deck's (%s): dropping it\n",
                         meloLogMs(), GST_OBJECT_NAME(incoming_->bin()));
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
        pipelineErrored_ = true;   // next loadTrack does a full NULL reset
        emit pipelineError(message);
    }, Qt::QueuedConnection);
}

// The outgoing deck carries on at full volume, as if the fade never began.
void AudioEngine::dropIncoming() {
    if (incoming_.get() == replacing_) replacing_ = nullptr;
    fadeTimer_.stop();
    fadeFrozen_ = false;
    fadePos_ = 0;
    pendingIncomingSeek_ = -1;
    incoming_.reset();
    incomingTrack_.clear();
    if (current_) current_->setVolume(1.0);
    if (videoIncoming_) { videoIncoming_.reset(); emit videoChanged(); }
}

// True when the element that posted a message sits inside the deck that is
// currently playing (or is the pipeline itself, which nothing else owns).
// Anything from a retiring or incoming deck is somebody else's problem.
bool AudioEngine::messageIsFromCurrentDeck(GstObject* src) const {
    if (!src) return true;
    if (GST_ELEMENT_CAST(src) == pipeline_) return true;
    // a message queued before its deck left the pipeline
    if (!gst_object_has_as_ancestor(src, GST_OBJECT(pipeline_))) return false;
    const auto inDeck = [src](const SourceDeck* d) {
        return d && d->bin() && (GST_OBJECT(d->bin()) == src
                                 || gst_object_has_as_ancestor(src, GST_OBJECT(d->bin())));
    };
    if (inDeck(current_.get())) return true;
    // Not in any deck we know about — a shared element (the mixer, the sink).
    // Those are the pipeline's own and do concern the current track.
    if (inDeck(incoming_.get())) return false;
    for (const auto& r : retiring_) if (inDeck(r.get())) return false;
    return true;
}

std::unique_ptr<SourceDeck> AudioEngine::makeDeck(const QString& pathOrUri, bool deferLink) {
    QString uri = pathOrUri;
    if (!uri.contains("://")) uri = QUrl::fromLocalFile(pathOrUri).toString();
    auto deck = std::make_unique<SourceDeck>(pipeline_, mixer_, uri.toStdString(), deferLink);
    if (muxedUrls_.contains(pathOrUri)) {
        deck->enableMuxedVideo(videoPlanar_ ? VideoDeck::Output::Planar : VideoDeck::Output::Rgba, videoWanted_);
        deck->muxedVideo()->onFirstFrame([this] {
            QMetaObject::invokeMethod(this, [this] { emit videoChanged(); }, Qt::QueuedConnection);
        });
    }

    // An immediately-linked deck joining a running pipeline needs its
    // timeline shifted to the mixer's position, else the mixer drops its
    // from-zero buffers as late. (Deferred-link decks pin at link time.)
    if (!deferLink) {
        GstState st = GST_STATE_NULL;
        gst_element_get_state(pipeline_, &st, nullptr, 0);
        if (st == GST_STATE_PLAYING || st == GST_STATE_PAUSED)
            deck->setStartOffset(deck->mixerTimelineNow());
    }

    // EOS fires on a GStreamer thread; marshal to the Qt main thread. Only the
    // CURRENT deck's EOS means "track ended" (retiring decks EOS silently).
    SourceDeck* raw = deck.get();
    deck->onReseekNeeded([this, raw] {
        QMetaObject::invokeMethod(this, [this, raw] {
            // The callback may outlive a superseded deck while queued.
            if (current_.get() == raw || incoming_.get() == raw)
                raw->continuePendingSeek();
        }, Qt::QueuedConnection);
    });
    deck->onEos([this, raw] {
        QMetaObject::invokeMethod(this, [this, raw] {
            // During a fade the OUTGOING deck is still current_ — its natural
            // EOS must NOT read as "track ended" (it would hard-advance the
            // queue and kill the fade). The INCOMING deck ending does count
            // (short track + long fade).
            if (incoming_) {
                if (incoming_.get() == raw) { currentEnded_ = true; emit trackEnded(); }
                return;
            }
            if (current_.get() == raw) { currentEnded_ = true; emit trackEnded(); }
        }, Qt::QueuedConnection);
    });
    return deck;
}

void AudioEngine::loadTrack(const QString& pathOrUri, const QString& trackId, double startAt) {
    if (!pipeline_) return;
    // A track that has not reached its end is cut by the user: its tail is dropped.
    // One that ended plays its tail out. The sink's mute is the user's, never melo's.
    const bool cut = tailCut_ || ((current_ || incoming_) && !currentEnded_);
    fadeTimer_.stop();
    fadeFrozen_ = false;   // a fade held by a pause goes with its decks
    fadePos_ = 0;
    forgetReplacement();
    incoming_.reset();
    retiring_.clear();      // hard cut: tear down everything old
    current_.reset();
    currentTrack_ = trackId;
    incomingTrack_.clear();
    videoIncoming_.reset();
    clearHold();
    videoCurrent_ = takePreparedVideo(trackId, "loading");
    startPictureClock(videoCurrent_.get());
    if (videoCurrent_) videoCurrent_->start();
    emit videoChanged();
    // A pipeline that posted ERROR is wedged — every later play would fail
    // (even local files). Full NULL reset clears it; decks are rebuilt anyway.
    if (pipelineErrored_ || mixerEnded_.load()) {
        gst_element_set_state(pipeline_, GST_STATE_NULL);
        pipelineErrored_ = false;
        mixerEnded_.store(false);
        sinkStarted_ = false;
        if (swapSinkPending_) swapSink();
    }
    currentEnded_ = false;
    if (cut) cutTail();
    current_ = makeDeck(pathOrUri);
    // a deck cannot seek before its first buffer: it plays silent until then.
    // raiseStart() can still set or move the start until that buffer.
    {
        SourceDeck* raw = current_.get();
        currentStartAt_ = startAt;
        auto heard = std::make_shared<std::atomic<bool>>(false);
        currentHeard_ = heard;
        if (startAt > 0) raw->setVolume(0.0);
        raw->onFirstBuffer([this, raw, heard] {
            heard->store(true);
            QMetaObject::invokeMethod(this, [this, raw] {
                if (current_.get() != raw || currentStartAt_ <= 0) return;
                std::fprintf(stderr, "[%9.1f] [audio] starting at %.2f\n", meloLogMs(), currentStartAt_);
                // the seek detaches the branch, so nothing before the start reaches the mixer once the volume is back
                raw->seekTo(currentStartAt_);
                raw->setVolume(1.0);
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
    if (!pipeline_) return;
    // From pause it is a hard cut. There is nothing playing to fade out, and
    // the fade path never sets the pipeline playing: it would mark the engine
    // unpaused over a paused pipeline, silence that play cannot undo.
    if (!current_ || seconds <= 0 || pipelineErrored_ || paused_) { loadTrack(pathOrUri, trackId, startAt); return; }
    // A previous fade still running: finish it instantly.
    if (incoming_) {
        fadeTimer_.stop();
        incoming_->setVolume(1.0);
        retiring_.clear();
        retiring_.push_back(std::move(current_));
        promoteIncoming();
    }
    forgetReplacement();
    incoming_ = makeDeck(pathOrUri, /*deferLink=*/true);   // don't stall the mixer while buffering
    incomingTrack_ = trackId;
    videoIncoming_ = takePreparedVideo(trackId, "fading to");
    startPictureClock(videoIncoming_.get());
    // only a prerolled deck dissolves from the outgoing picture
    dissolveOutgoing_ = (videoIncoming_ && videoIncoming_->hasFrame()) || (incoming_->muxedVideo() && videoWanted_);
    if (videoIncoming_) videoIncoming_->start();
    emit videoChanged();
    incoming_->setVolume(0.0);
    pendingIncomingSeek_ = startAt > 0 ? startAt : -1;
    incomingFading_ = false;
    // The fade starts only when the incoming deck actually produces audio —
    // starting on URL arrival fades the outgoing track into preroll silence.
    SourceDeck* raw = incoming_.get();
    std::fprintf(stderr, "[%9.1f] [xfade] deck created, waiting for first buffer (fade %.1fs)\n", meloLogMs(), seconds);
    incoming_->onFirstBuffer([this, raw, seconds] {
        std::fprintf(stderr, "[%9.1f] [xfade] first buffer from incoming deck\n", meloLogMs());
        QMetaObject::invokeMethod(this, [this, raw, seconds] {
            if (incoming_.get() != raw) {
                std::fprintf(stderr, "[%9.1f] [xfade] fade-start ignored: deck superseded\n", meloLogMs());
                return;
            }
            std::fprintf(stderr, "[%9.1f] [xfade] fade started\n", meloLogMs());
            incomingFading_ = true;
            if (pendingIncomingSeek_ >= 0) {   // silence-skip that raced preroll
                incoming_->seekTo(pendingIncomingSeek_);
                pendingIncomingSeek_ = -1;
            }
            fadePos_ = 0;
            fadeStep_ = 0.05 / seconds;   // 50 ms ticks
            if (paused_) fadeFrozen_ = true;   // a fade never runs during a pause
            else fadeTimer_.start();
        }, Qt::QueuedConnection);
    });
    incoming_->syncState();
    paused_ = false;
}

void AudioEngine::onFadeTick() {
    fadePos_ += fadeStep_;
    const double p = std::min(fadePos_, 1.0);
    const double vOut = std::cos(p * M_PI / 2.0);   // equal-power
    const double vIn  = std::sin(p * M_PI / 2.0);
    if (current_)  current_->setVolume(vOut);
    if (incoming_) incoming_->setVolume(vIn);
    if (p >= 1.0) {
        std::fprintf(stderr, "[%9.1f] [xfade] fade complete\n", meloLogMs());
        fadeTimer_.stop();
        retiring_.push_back(std::move(current_));
        promoteIncoming();
        emit videoChanged();
        // Teardown of the faded-out deck: safe now that its volume is 0.
        retiring_.clear();
    }
}

void AudioEngine::promoteIncoming() {
    currentHeard_.reset();   // a faded-in deck has played
    current_ = std::move(incoming_);
    currentTrack_ = std::move(incomingTrack_);
    incomingTrack_.clear();
    videoCurrent_ = std::move(videoIncoming_);
    currentEnded_ = false;
    clearHold();
}

void AudioEngine::stop(bool keepPreparedVideo) {
    const bool cut = (current_ || incoming_) && !currentEnded_;
    dropVideoDecks(keepPreparedVideo);
    fadeTimer_.stop();
    fadeFrozen_ = false;
    fadePos_ = 0;
    forgetReplacement();
    incoming_.reset();
    retiring_.clear();
    current_.reset();
    currentTrack_.clear();
    incomingTrack_.clear();
    currentEnded_ = false;
    if (!pipeline_) return;
    if (cut) cutTail();
    gst_element_set_state(pipeline_, GST_STATE_PAUSED);
}

// Main thread, with the old decks off the mixer.
void AudioEngine::cutTail() {
    tailCutFrom_ = GST_CLOCK_TIME_NONE;
    tailCutSkip_ = true;
    tailCut_ = true;
    clearSinkBuffer();
}

// What the sound server holds is dropped: pulsesink's clear is a stream flush that does
// not wait, and neither resets the mixer's timeline nor recreates the stream.
void AudioEngine::clearSinkBuffer() {
    if (!audibleReal_ || !GST_IS_AUDIO_BASE_SINK(audibleReal_)) return;
    if (GstAudioRingBuffer* ring = GST_AUDIO_BASE_SINK(audibleReal_)->ringbuffer)
        gst_audio_ring_buffer_clear_all(ring);
}

void AudioEngine::setPaused(bool paused) {
    if (!pipeline_ || paused_ == paused) return;
    paused_ = paused;
    // a fade freezes with the audio and resumes with it
    if (paused) {
        if (fadeTimer_.isActive()) { fadeTimer_.stop(); fadeFrozen_ = true; }
    } else if (fadeFrozen_) {
        fadeFrozen_ = false;
        fadeTimer_.start();
    }
    GstState was = GST_STATE_NULL, pending = GST_STATE_VOID_PENDING;
    gst_element_get_state(pipeline_, &was, &pending, 0);
    gst_element_set_state(pipeline_, paused ? GST_STATE_PAUSED : GST_STATE_PLAYING);
    // a deck joining mid-play leaves the pipeline PAUSED in name only, its sink still playing: each child pauses
    if (paused && was == GST_STATE_PAUSED && pending != GST_STATE_VOID_PENDING) {
        GstIterator* it = gst_bin_iterate_elements(GST_BIN(pipeline_));
        gst_iterator_foreach(it, [](const GValue* v, gpointer) {
            gst_element_set_state(GST_ELEMENT(g_value_get_object(v)), GST_STATE_PAUSED);
        }, nullptr);
        gst_iterator_free(it);
    }
}

void AudioEngine::finishFadeNow() {
    if (!incoming_) return;
    fadeTimer_.stop();
    fadeFrozen_ = false;
    if (current_) current_->setVolume(0.0);
    incoming_->setVolume(1.0);
    retiring_.push_back(std::move(current_));
    promoteIncoming();
    emit videoChanged();
    retiring_.clear();
    std::fprintf(stderr, "[%9.1f] [xfade] fade cut short\n", meloLogMs());
}

bool AudioEngine::raiseStart(double seconds) {
    if (seconds <= 0) return false;
    if (incoming_) {
        if (incoming_.get() == replacing_ || incomingFading_) return false;
        pendingIncomingSeek_ = seconds;   // the fade starts there
        return true;
    }
    if (!current_ || !currentHeard_ || currentHeard_->load()) return false;
    currentStartAt_ = seconds;
    current_->setVolume(0.0);
    // the first buffer may have passed between the check and the mute: its callback still seeks
    return true;
}

void AudioEngine::seekTo(double seconds, bool cutFade) {
    seekToDecks(seconds, cutFade);
    emit seeked();
}

void AudioEngine::seekToDecks(double seconds, bool cutFade) {
    const double s = std::max(0.0, seconds);
    if (incoming_ && incoming_.get() == replacing_) {
        pendingIncomingSeek_ = s;   // applied on its first buffer
        if (VideoDeck* v = videoOf(incoming_.get(), videoIncoming_)) v->seekTo(videoPositionFor(s, v->offset()));
        return;
    }
    if (incoming_) {
        if (!cutFade) {
            // internal silence-skip: it targets the INCOMING track. Leave the
            // fade envelope alone; a deck still prerolling can't seek yet, so
            // park the position and apply it on its first buffer.
            if (!incoming_->seekTo(s)) pendingIncomingSeek_ = s;
            if (VideoDeck* v = videoOf(incoming_.get(), videoIncoming_)) v->seekTo(videoPositionFor(s, v->offset()));
            return;
        }
        // user scrub during a crossfade = they took control of the incoming
        // track: cut the fade to full volume instead of staying half-quiet
        // and ramping (the outgoing deck retires immediately)
        finishFadeNow();
    }
    // a track whose end emptied the mixer is played again from there, as Play would
    if (current_ && currentEnded_ && mixerEnded_.load()) {
        loadTrack(QString::fromStdString(current_->uri()), currentTrack_, s);
        return;
    }
    if (current_) current_->seekTo(s);
    if (VideoDeck* v = videoOf(current_.get(), videoCurrent_)) v->seekTo(videoPositionFor(s, v->offset()));
}

std::unique_ptr<VideoDeck> AudioEngine::makeVideoDeck(const QString& url) {
    QString uri = url;
    if (!uri.contains("://")) uri = QUrl::fromLocalFile(url).toString();
    auto deck = std::make_unique<VideoDeck>(uri.toStdString(),
        videoPlanar_ ? VideoDeck::Output::Planar : VideoDeck::Output::Rgba);
    videoLostReported_ = nullptr;   // the address may be a dropped deck's
    deck->onFirstFrame([this] {
        QMetaObject::invokeMethod(this, [this] { emit videoChanged(); }, Qt::QueuedConnection);
    });
    // a paused picture fetches from when the new place's frame is there, not from the seek
    deck->onSeekLanded([this] {
        QMetaObject::invokeMethod(this, [this] { emit seeked(); }, Qt::QueuedConnection);
    });
    return deck;
}

// keepPrepared: the deck prepared for the next track stays, for a play that resolves its stream again
void AudioEngine::dropVideoDecks(bool keepPrepared) {
    clearHold();
    bool had = videoCurrent_ || videoIncoming_ || (videoPending_ && !keepPrepared);
    for (SourceDeck* d : {current_.get(), incoming_.get()})
        if (d && d->muxedVideo() && d->muxedVideo()->shown()) { d->setMuxedVideoShown(false); had = true; }
    videoCurrent_.reset();
    videoIncoming_.reset();
    if (!keepPrepared) {
        videoPending_.reset();
        videoPendingTrack_.clear();
    }
    if (had) emit videoChanged();
}

// A video deck that errored is dropped; audio carries on without it. The
// playing track's is reported, so its picture is asked for again.
void AudioEngine::dropFailedVideoDecks() {
    bool dropped = false;
    QString lost;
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

// The prepared deck becomes the track's picture unless it is another track's,
// or made long ago and still without a picture (a dead stream).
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

// The playing track's picture that failed, or gave nothing for 5 s of audio,
// is reported once a deck; the audio never waits for it.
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
    videoWanted_ = on;
#ifdef MELO_DEV_SWITCHES
    if (on && qEnvironmentVariableIsSet("MELO_LAZY_WARM")) {   // hand test only
        std::vector<std::string> codecs;
        for (const QString& c : videoCodecs_) codecs.push_back(c.toStdString());
        VideoDeck::warmDecoders(codecs);
    }
#endif
    if (!on) clearHold();
    // a muxed picture costs no download to bring back, so it stops decoding at once
    bool any = false;
    for (SourceDeck* d : {current_.get(), incoming_.get()})
        if (d && d->muxedVideo() && d->muxedVideo()->shown() != on) { d->setMuxedVideoShown(on); any = true; }
    if (any) emit videoChanged();
}

void AudioEngine::dropVideoDecksIfUnwanted() {
    if (!videoWanted_) dropVideoDecks();
}

void AudioEngine::setMuxedVideo(const QString& url) {
    if (muxedUrls_.size() > 32) muxedUrls_.clear();
    muxedUrls_.insert(url);
}

// The picture of the deck that owns the position: a separate video deck, or the
// audio deck's own for a muxed stream.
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
    if (!videoWanted_) {
        std::fprintf(stderr, "[%9.1f] [video] engine ignores %s: not wanted\n", meloLogMs(), qPrintable(trackId));
        return;
    }
    if (incoming) {
        logOutputLead(lead_.value() ? measureOutputLead() : estimatedOutputLead(), true);
        videoPending_ = makeVideoDeck(url);          // prerolls; bound at the next deck switch
        videoPendingTrack_ = trackId;
        videoPending_->setOffset(offsetSeconds);
        // a delay past the lead starts it further in; parked until it can seek
        if (const double at = videoPositionFor(0, offsetSeconds); at > 0.05) videoPending_->seekTo(at);
        return;
    }
    // "current" is whichever audio deck owns the position: the incoming one mid-fade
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
    deck->setOffset(offsetSeconds);
    const double pos = audio->positionSeconds();
    if (const double at = videoPositionFor(std::max(pos, 0.0), offsetSeconds); at > 0.05) deck->seekTo(at);
    deck->start();
    if (incoming_) videoIncoming_ = std::move(deck);
    else videoCurrent_ = std::move(deck);
    emit videoChanged();
}

void AudioEngine::discardPendingVideo() { videoPending_.reset(); videoPendingTrack_.clear(); }

// the deck of the track that owns the position: the incoming one mid-fade
bool AudioEngine::hasVideoDeck() const {
    return incoming_ ? videoOf(incoming_.get(), videoIncoming_) != nullptr
                     : videoOf(current_.get(), videoCurrent_) != nullptr;
}

// The output queue's and the sink's configured sizes, for the moments before the sink has played anything.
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

// autoaudiosink makes its device's sink only at READY.
void AudioEngine::resolveAudibleReal() {
    if (!audibleSink_ || audibleReal_ != audibleSink_ || !GST_IS_BIN(audibleSink_)) return;
    GstElement* real = realSink(audibleSink_);
    if (real == audibleReal_) { gst_object_unref(real); return; }
    gst_object_unref(audibleReal_);
    audibleReal_ = real;
}

// The sink's lead is what it was handed less what its clock says was heard: the
// clock counts samples read off the ring less the ring's delay() (gstaudiobasesink.c,
// gst_audio_base_sink_get_time), pulsesink's is pa_stream_get_time.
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
    // fakesink and appsink hold nothing: with sync on they wait for the clock
    if (!audibleReal_ || !GST_IS_AUDIO_BASE_SINK(audibleReal_)) { l.measured = audibleReal_ != nullptr; return l; }
    auto* sink = GST_AUDIO_BASE_SINK(audibleReal_);
    GstAudioRingBuffer* ring = sink->ringbuffer;
    if (!ring || !gst_audio_ring_buffer_is_acquired(ring) || !sink->provided_clock
        || !GST_IS_AUDIO_CLOCK(sink->provided_clock))
        return l;
    const int rate = GST_AUDIO_INFO_RATE(&ring->spec.info);
    // next_sample is the streaming thread's; a read mid-write fails the range check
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

// Once a second while it moves by 5 ms or more, and at every picture's attach.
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

// Under a quarter second the ring catches up by itself; past it the deck seeks.
void AudioEngine::setVideoOffset(const QString& trackId, double seconds) {
    if (trackId.isEmpty()) return;
    bool moved = false, found = false;
    const auto apply = [&](VideoDeck* v, SourceDeck* audio) {
        if (!v || v->embedded()) return;
        found = true;
        const double was = v->offset();
        if (std::abs(was - seconds) < 1e-6) return;
        v->setOffset(seconds);
        const double pos = audio ? audio->positionSeconds() : 0.0;
        if (std::abs(was - seconds) >= 0.25 || !audio) v->seekTo(videoPositionFor(std::max(pos, 0.0), seconds));
        moved = true;
    };
    if (currentTrack_ == trackId) apply(videoCurrent_.get(), current_.get());
    if (incomingTrack_ == trackId) apply(videoIncoming_.get(), incoming_.get());
    if (videoPendingTrack_ == trackId) apply(videoPending_.get(), nullptr);
    std::fprintf(stderr, "[%9.1f] [video] audio delay for %s: %+.0f ms%s\n", meloLogMs(), qPrintable(trackId),
                 seconds * 1000, found ? "" : " (no deck)");
    if (moved) emit seeked();   // a paused picture fetches the new place
}

VideoView AudioEngine::videoView() {
    dropFailedVideoDecks();
    VideoView v;
    v.trackId = incoming_ ? incomingTrack_ : currentTrack_;
    VideoDeck* cur = videoOf(current_.get(), videoCurrent_);
    VideoDeck* inc = videoOf(incoming_.get(), videoIncoming_);
    if (!cur && !inc) { clearHold(); return v; }
    // Mid-fade the picture is the incoming track's; the outgoing one shows only
    // under it, and never again once the view has gone empty.
    if (incoming_) {
        if (inc)
            if (auto f = inc->frameAt(videoPositionFor(position(), inc->offset()))) v.incoming = f->px;
        if (!v.incoming) { dissolveOutgoing_ = false; return v; }
        if (dissolveOutgoing_ && cur && current_)
            if (auto f = cur->frameAt(videoPositionFor(current_->positionSeconds(), cur->offset()))) v.main = f->px;
        v.mix = fadeProgress();
        if (!v.main) { v.main = v.incoming; v.incoming = nullptr; v.mix = 0; }
        notePicture(v, inc, !v.incoming || v.mix >= 1);
        return v;
    }
    if (cur && current_)
        if (auto f = cur->frameAt(videoPositionFor(current_->positionSeconds(), cur->offset()))) { v.main = f->px; v.behind = f->behind; }
    if (v.main) notePicture(v, cur, true);
    // a re-attach holds the last picture of the same track until the new deck's first frame
    if (v.main) { lastMainPixels_ = v.main; lastMainTrack_ = v.trackId; }
    else if (lastMainTrack_ == v.trackId && lastMainPixels_) { v.main = lastMainPixels_; v.behind = true; }
    return v;
}

void AudioEngine::startPictureClock(const VideoDeck* prepared) {
    pictureClock_ = {meloLogMs(), false, false, prepared};
}

// One line when a track's own picture first reaches the view, one when it covers it
// (the end of a dissolve): ms since the track switch.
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
    // v is the slider position on PulseAudio's cubic (perceptual) scale;
    // GStreamer's "volume" is linear gain. Cubing makes melo's percentage match
    // KDE's mixer and spreads usable levels across the slider's travel.
    const double gain = vol * vol * vol;
    const double was = masterGain_;
    masterGain_ = gain;
    const qint64 now = qint64(meloLogMs());
    sentGains_.erase(std::remove_if(sentGains_.begin(), sentGains_.end(),
                                    [now](const auto& s) { return now - s.second > 2000; }), sentGains_.end());
    sentGains_.emplace_back(gain, now);
    // a fade down keeps the old level on the stream until it has played: its echo is melo's too
    sentGains_.emplace_back(was, now);
    // the platform sink's stream volume: instant (faded on PipeWire); fbvol: element fallback
#ifdef MELO_PIPEWIRE_VOLUME
    if (pwVolume_ && sinkVol_ && sinkVol_ == audibleReal_ && pwVolume_->set(gain)) {}
    else
#endif
    if (sinkVol_) g_object_set(sinkVol_, "volume", gain, nullptr);
    if (vizVol_) g_object_set(vizVol_, "volume", gain, nullptr);
}

// The server rounds a volume to its own steps: an echo matches within 0.002 on the slider scale.
void AudioEngine::onOutsideVolume(double gain) {
    const double v = std::cbrt(std::max(gain, 0.0));
    const auto near = [v](double g) { return std::abs(std::cbrt(g) - v) < 0.002; };
    if (near(masterGain_)) return;
    const qint64 now = qint64(meloLogMs());
    for (const auto& s : sentGains_)
        if (now - s.second <= 2000 && near(s.first)) return;
    masterGain_ = gain;
    if (vizVol_) g_object_set(vizVol_, "volume", gain, nullptr);
    std::fprintf(stderr, "[%9.1f] [audio] stream volume set outside melo: %.0f%%\n", meloLogMs(), v * 100);
    emit volumeChangedOutside(std::min(v, 1.0));
}

// isfinite guard: std::clamp(NaN, -24.0, 12.0) returns NaN, which would reach
// the equalizer's filter coefficients and silence the output. The state is
// stored even when the element is missing, so eqBands() reports the curve.
void AudioEngine::setEqBand(int band, double db) {
    if (band < 0 || band > 9 || !std::isfinite(db)) return;
    eqBands_[band] = std::clamp(db, -24.0, 12.0);
    if (!eq_) return;
    char prop[8];
    std::snprintf(prop, sizeof(prop), "band%d", band);
    // band0..band9 are Double: pass a double, never an integer literal.
    g_object_set(eq_, prop, eqBands_[band], nullptr);
}

// equalizer-10bands has no overall gain (band0..band9 and nothing else), so the
// preamp is a `volume` element ahead of it. dB in, linear at the property —
// +12 dB is 3.98, comfortably inside volume's 0..10 range.
void AudioEngine::setPreamp(double db) {
    if (!std::isfinite(db)) return;   // see setEqBand: the clamp will not do it
    preampDb_ = std::clamp(db, -12.0, 12.0);
    if (preampEl_) g_object_set(preampEl_, "volume", dbToLinearGain(preampDb_), nullptr);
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

// g_object_set collects a float property as a double, so an integer literal
// (g_object_set(pan_, "panorama", 0, nullptr)) corrupts the value. The
// isfinite guard is needed because std::clamp(NaN, -1.0, 1.0) returns NaN.
void AudioEngine::setBalance(double v) {
    if (!std::isfinite(v)) return;
    balance_ = std::clamp(v, -1.0, 1.0);
    if (pan_) g_object_set(pan_, "panorama", static_cast<gfloat>(balance_), nullptr);
}

// A replacement deck still prerolling counts as the seek it carries.
bool AudioEngine::seekPending() const {
    if (incoming_ && incoming_.get() == replacing_) return true;
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d && d->seekPending();
}

double AudioEngine::position() const {
    if (incoming_ && incoming_.get() == replacing_) return pendingIncomingSeek_;
    const SourceDeck* d = incoming_ ? incoming_.get() : current_.get();
    return d ? d->positionSeconds() : -1;
}

void AudioEngine::forgetReplacement() {
    replacing_ = replacement_ = stallReported_ = nullptr;
}

// A seek with no data for seekTimeoutMs_ cannot recover in its own deck: the
// demuxer holds it while the source is blocked, so a re-sent seek never
// reaches the source. The deck is replaced; a replacement that stalls too
// reports the track as failed, once.
void AudioEngine::watchStuckSeeks() {
    if (replacement_ && replacement_ != replacing_ && replacement_ == incoming_.get()
        && !incoming_->seekPending())
        replacement_ = nullptr;   // landed; a later stall is a new one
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
        return;   // a seek on the outgoing deck ends with the fade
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

// The stuck deck is never relinked: a linked input with no data stalls the
// mixer. A fresh deck on the same URI fades in over it (0.3 s) and takes the
// newest target on its first buffer; the bound video deck stays bound.
void AudioEngine::replaceStuckDeck(bool isIncoming) {
    SourceDeck* stuck = isIncoming ? incoming_.get() : current_.get();
    const double waited = stuck->seekWaitedMs();
    if (stuck == replacement_) { reportStalled(stuck, waited); return; }
    if (stuck == stallReported_) return;
    const double target = std::max(0.0, stuck->requestedSeek());
    std::fprintf(stderr, "[%9.1f] [%s] seek to %.2f s has no data after %.1f s; replacing the deck\n",
                 meloLogMs(), GST_OBJECT_NAME(stuck->bin()), target, waited / 1000.0);
    replaceDuration_ = stuck->durationSeconds();
    auto deck = makeDeck(QString::fromStdString(stuck->uri()), /*deferLink=*/true);
    deck->setVolume(0.0);
    SourceDeck* raw = deck.get();
    fadeTimer_.stop();
    fadeFrozen_ = false;
    if (isIncoming) {
        // the outgoing deck holds its level; the fade resumes where it was
        retiring_.push_back(std::move(incoming_));
        incoming_ = std::move(deck);
    } else {
        incoming_ = std::move(deck);
        incomingTrack_ = currentTrack_;
        videoIncoming_ = std::move(videoCurrent_);
        dissolveOutgoing_ = false;
        fadePos_ = 0;
        fadeStep_ = 0.05 / 0.3;
    }
    pendingIncomingSeek_ = target;
    replacing_ = replacement_ = raw;
    replaceStartedMs_ = meloLogMs();
    incoming_->onFirstBuffer([this, raw] {
        QMetaObject::invokeMethod(this, [this, raw] {
            if (incoming_.get() != raw || replacing_ != raw) return;
            replacing_ = nullptr;
            if (pendingIncomingSeek_ >= 0) {
                incoming_->seekTo(pendingIncomingSeek_);
                pendingIncomingSeek_ = -1;
            }
            if (paused_) fadeFrozen_ = true;
            else fadeTimer_.start();
        }, Qt::QueuedConnection);
    });
    incoming_->syncState();
}
// Playing with the position still for 3 s: log the output's state once, and
// once more when it moves again.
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
        SpectrumSource::feed(f, n);   // audio-reactive backgrounds tap
        gst_buffer_unmap(buf, &map);
    }
    gst_sample_unref(sample);
    return GST_FLOW_OK;
}

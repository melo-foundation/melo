#pragma once
#include <gst/gst.h>
#include <gst/app/gstappsink.h>
#include "OutputLead.h"
#include "VideoFrameSource.h"
#include <QObject>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QTimer>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <memory>
#include <string>
#include <vector>

class PcmQueue;
class SourceDeck;
class VideoDeck;

// GStreamer's `volume` takes a linear multiplier (1.0 = unity) and Winamp's
// preamp is dB, so dB is stored and converted only at the property. Amplitude
// ratio, hence /20; /10 would double every boost.
inline double dbToLinearGain(double db) { return std::pow(10.0, db / 20.0); }

// GStreamer engine. Static chain:
//   audiomixer -> volume(preamp) -> equalizer-10bands -> audiopanorama(balance) -> tee
//     -> {queue -> audioconvert -> pulsesink or wasapi2sink(master volume),
//         queue -> volume(viz) -> appsink}
// The preamp is its own `volume` element, ahead of the bands as in Winamp,
// because equalizer-10bands has no overall gain (tst_audioengine asserts it).
// Without either the branch ends in volume(master) -> autoaudiosink; either
// way master volume is downstream of balance. audiopanorama is optional.
// Tracks play on SourceDeck bins feeding the mixer; two live decks during crossfade.
// Emits position/duration/EOS so PlaybackCoordinator owns all sequencing policy.
class PipeWireVolume;
class AudioEngine : public QObject, public VideoFrameSource {
    Q_OBJECT
public:
    explicit AudioEngine(PcmQueue& vizQueue, QObject* parent = nullptr);
    ~AudioEngine() override;

    // Hard-cut load: tears down current deck, starts the new URI immediately.
    // cutFade: a USER scrub finishes an in-flight crossfade (they took
    // control); internal seeks (silence skipStart) pass false and seek the
    // incoming deck without disturbing the fade envelope.
    void seekTo(double seconds, bool cutFade = true);
    // startAt: the first audible moment; the deck is silent until it is there
    void loadTrack(const QString& pathOrUri, const QString& trackId = {}, double startAt = 0);
    // Crossfade: new deck fades in over `seconds` while current fades out.
    void crossfadeTo(const QString& pathOrUri, double seconds, const QString& trackId = {}, double startAt = 0);
    void stop(bool keepPreparedVideo = false);   // tear down all decks
    // The newest deck starts at `seconds` if it has played nothing yet; false once it has.
    bool raiseStart(double seconds);

    void setPaused(bool paused);
    bool paused() const { return paused_; }
    bool hasDeck() const { return current_ || incoming_; }   // a track is loaded, heard or not
    // complete an in-flight crossfade instantly (incoming to full volume,
    // outgoing retired) — a seek means the user took control of the track
    void finishFadeNow();
    void setMasterVolume(double v);       // 0..1 (sink stream volume: instant; viz element mirrors)
    double masterVolume() const { return std::cbrt(masterGain_); }   // 0..1, the slider's scale
    double masterGain() const { return masterGain_; }                // linear, what the sink applies
    void setEqBand(int band, double db);  // absolute dB, -24..+12
    // The EQ curve the engine applies, in dB, and its only copy: MeloUi.eq.bands
    // reads through to here, so melo's EQ window, applyEqConfig and plugins all
    // write and see the same array.
    std::array<double, 10> eqBands() const { return eqBands_; }
    void setPreamp(double db);            // Winamp preamp, -12..+12 dB
    double preamp() const { return preampDb_; }   // dB, not the linear gain
    // Diagnostics: what GStreamer ACTUALLY has on the elements, read back off
    // them, versus what eqBands()/preamp() say was asked for. The two must
    // agree — a setter that stores but never applies is otherwise invisible,
    // and so is a stage that was never found by name.
    std::array<double, 10> eqBandGains() const;   // dB, off band0..band9
    double preampLinearGain() const;              // linear factor; -1 = no stage
    // ...and whether the pipeline itself is running, which paused() only
    // claims: the two drifting apart is silence with the play button lit
    bool pipelinePlaying() const;
    GstElement* audibleSink() const { return audibleSink_; }   // what the speakers get
    // The output: a device's sink (floating ref taken), or null for the system default.
    // Mid-track it waits for the output branch to idle, so the position carries on.
    // False when the sink will not open; the current output stays.
    bool useOutput(GstElement* sink);
    bool outputSwapPending() const { return swapProbe_ != 0; }
    GstElement* outputDevice() const { return audibleReal_; }   // the sink itself, inside its convert
    // A fresh sink on melo's output for another pipeline: the device's (floating, taken)
    // or the system default's; a fakesink under MELO_FAKE_SINK whatever the device.
    GstElement* makeOutputSink(GstElement* device) const;
    void setBalance(double v);            // -1 left .. 0 centre .. +1 right
    double position() const;              // current-track seconds (or -1)
    double mixerPositionSeconds() const;  // master timeline (diagnostics)
    double duration() const;              // current-track seconds (or -1)
    // A seek with no data after this long is dropped, so the next one goes through.
    void setSeekTimeoutMs(double ms) { seekTimeoutMs_ = ms; }
    bool seekPending() const;             // the position-owning deck awaits a seek's first buffer

    // ---- video: decks are made only while a surface wants them --------------
    void setVideoWanted(bool on);   // false keeps the decks until dropVideoDecksIfUnwanted()
    void dropVideoDecksIfUnwanted();
    QStringList videoCodecs() const { return videoCodecs_; }
    // Decks hand over NV12/I420 by default; false asks videoconvert
    // for RGBA, for a build without the planar material.
    void setVideoPlanar(bool on) { videoPlanar_ = on; }
    // this url carries audio and picture in one stream: its audio deck feeds the picture
    void setMuxedVideo(const QString& url);
    bool videoFromAudioDeck() const;   // the shown picture comes from the audio deck's own pipeline
    uint64_t muxedFramesIn() const;    // compressed frames that audio deck let into its decoder
    // incoming = prerolled for the next track; trackId empty = unknown, binds to whatever plays
    // offsetSeconds: the track's audio delay against this picture (a linked video file)
    void attachVideo(const QString& url, bool incoming, const QString& trackId, double offsetSeconds = 0);
    // a new audio delay for a track's decks, live: playing, fading in or prepared
    void setVideoOffset(const QString& trackId, double seconds);
    void discardPendingVideo();
    // A prepared deck with no picture this long after it was made is dropped at the switch.
    void setPreparedVideoTimeoutMs(double ms) { preparedVideoTimeoutMs_ = ms; }
    void dropVideoDecks(bool keepPrepared = false);
    bool hasVideoDeck() const;
    void dropFailedVideoDecks();
    double fadeProgress() const { return fadeTimer_.isActive() || fadeFrozen_ ? std::min(fadePos_, 1.0) : 0.0; }
    VideoView videoView() override;
    // What is heard trails the deck's position by the measured output lead:
    // frames are picked that much earlier (about 120 ms on pulsesink).
    double outputLatencySeconds() const;
    OutputLead measureOutputLead();   // one reading, unsmoothed
    // Hidden ui key videoSyncMs; positive shows the picture later.
    void setVideoSyncMs(int ms) { videoSyncMs_ = ms; }
    double videoLeadSeconds() const { return outputLatencySeconds() + videoSyncMs_ / 1000.0; }
    double videoPositionFor(double audioSeconds, double offsetSeconds = 0) const;   // never below 0

signals:
    void positionTick(double seconds, double duration);   // ~4 Hz while playing
    void trackEnded();                                     // current deck hit EOS
    void pipelineError(const QString& message);
    void videoChanged();   // a deck appeared, got its first frame, or went away
    void seeked();         // seekTo ran: the position moved under a paused picture
    void videoLost(const QString& trackId);   // the playing track's picture failed or stopped coming
    void volumeChangedOutside(double volume);   // 0..1 slider scale; set by a mixer app

private:
    static GstFlowReturn onNewSample(GstAppSink* sink, gpointer user);
    void buildPipeline();
    void watchSink();
    void logSink();
    void swapSink();
    void installSink(GstElement* upstream, GstElement* next);
    GstElement* makeDefaultSink() const;
    void connectVolumeNotify();
    void finishOutputSwap();
    static void markSwapReady(AudioEngine* e);
    bool fromSink(GstObject* src) const;
    enum class DefaultSink { Platform, Fake, Auto };
    DefaultSink defaultSink_ = DefaultSink::Auto;
    GstElement* pendingSink_ = nullptr;   // the chosen output, until the branch idles
    GstPad* swapPad_ = nullptr;           // the branch's pad into the sink, blocked for the swap
    gulong swapProbe_ = 0, idleProbe_ = 0;
    std::atomic<bool> swapReady_{false}, idleFired_{false};
    std::string sinkLogged_;
    QSet<QByteArray> failedSinks_;   // factories that would not start this run
    bool sinkStarted_ = false;       // the audible sink reached PAUSED since the last NULL reset
    bool swapSinkPending_ = false;
    std::unique_ptr<SourceDeck> makeDeck(const QString& pathOrUri, bool deferLink = false);
    void onFadeTick();
    void seekToDecks(double seconds, bool cutFade);

    PcmQueue&   vizQueue_;
    GstElement* pipeline_ = nullptr;
    GstElement* mixer_    = nullptr;
    GstElement* preampEl_ = nullptr;   // volume(preamp), ahead of the bands
    GstElement* eq_       = nullptr;
    GstElement* pan_      = nullptr;   // audiopanorama (balance); null if unavailable
    GstElement* vizVol_   = nullptr;   // viz-branch volume (visualizer parity)
    GstElement* sinkVol_  = nullptr;   // GstStreamVolume sink (audible, instant)
    // A mixer app's change to the stream volume reaches melo; its own sends of the
    // last 2 s come back as echoes and are not one.
    void onOutsideVolume(double gain);
    std::vector<std::pair<double, qint64>> sentGains_;   // linear gain, meloLogMs
    double masterGain_ = 1.0;   // linear
    // A cut the user made drops what is queued past the mixer: every buffer at the
    // sink until the first one the mixer began after the cut.
    void cutTail();
    void clearSinkBuffer();
    bool currentEnded_ = false;   // the current deck reached its own end
    std::atomic<bool> tailCut_{false};
    std::atomic<guint64> tailCutFrom_{GST_CLOCK_TIME_NONE};   // PTS of the mixer's first buffer made after the cut
    std::atomic<bool> tailCutSkip_{false};   // the buffer in the mixer when the cut came is still the old track's
    GstElement* appsink_  = nullptr;

    bool messageIsFromCurrentDeck(GstObject* src) const;
    void onBusMessage(GstMessage* msg);
    void handleBusError(GstObject* src, const QString& message);
    void dropIncoming();   // an incoming deck that errored; the outgoing one plays on
    double seekTimeoutMs_ = 10000;
    void watchStuckSeeks();
    void replaceStuckDeck(bool isIncoming);
    void reportStalled(SourceDeck* d, double waitedMs);
    void forgetReplacement();
    // Compared, never dereferenced: the incoming deck while it prerolls, the
    // replacement until its seek lands, and the deck already reported stalled.
    SourceDeck* replacing_ = nullptr;
    SourceDeck* replacement_ = nullptr;
    SourceDeck* stallReported_ = nullptr;
    double replaceStartedMs_ = 0;
    double replaceDuration_ = -1;   // the stuck deck's, shown while the replacement prerolls

    std::unique_ptr<SourceDeck> current_;
    std::unique_ptr<SourceDeck> incoming_;   // during crossfade
    double pendingIncomingSeek_ = -1;        // silence-skip landed before the deck prerolled
    bool incomingFading_ = false;            // the incoming deck's first buffer arrived
    double currentStartAt_ = 0;              // where a loaded deck starts, until its first buffer
    std::shared_ptr<std::atomic<bool>> currentHeard_;   // set on its first buffer, from GStreamer's thread
    std::vector<std::unique_ptr<SourceDeck>> retiring_;  // fading out, torn down on fade end

    QTimer posTimer_;
    void watchStall(double pos);
    void logStall() const;
    double stallPos_ = -1;
    int stallTicks_ = 0;   // posTimer_ ticks with the position still
    QTimer fadeTimer_;
    double fadePos_ = 0, fadeStep_ = 0;
    bool fadeFrozen_ = false;   // fade suspended by pause
    bool pipelineErrored_ = false;   // bus ERROR seen; loadTrack must NULL-reset
    std::atomic<bool> mixerEnded_{false};   // the mixer passed EOS: loadTrack must NULL-reset
    bool paused_ = false;
    std::array<double, 10> eqBands_ = {0,0,0,0,0,0,0,0,0,0};
    double preampDb_ = 0.0;     // dB; converted to a linear factor at the element
    double balance_ = 0.0;

    std::unique_ptr<VideoDeck> makeVideoDeck(const QString& url);
    std::unique_ptr<VideoDeck> videoCurrent_;    // bound to current_
    std::unique_ptr<VideoDeck> videoIncoming_;   // bound to incoming_
    std::unique_ptr<VideoDeck> videoPending_;    // prerolled, bound by the next loadTrack/crossfadeTo
    std::shared_ptr<const VideoPixels> lastMainPixels_;   // shown while a re-attached deck has no frame yet
    // The track each audio deck, the pending video deck and the hold belong to (empty: unknown);
    // a video deck binds only to its own track's audio deck.
    QString currentTrack_, incomingTrack_, videoPendingTrack_, lastMainTrack_;
    bool dissolveOutgoing_ = false;   // the outgoing picture may show under the incoming one this fade
    void promoteIncoming();   // the incoming deck and its video become current at a fade's end
    std::unique_ptr<VideoDeck> takePreparedVideo(const QString& trackId, const char* doing);
    void watchVideo();
    const VideoDeck* videoLostReported_ = nullptr;   // compared, never dereferenced
    // The track switch the next picture belongs to, for the first-picture log.
    struct PictureClock { double switchMs = 0; bool first = false, full = false; const VideoDeck* prepared = nullptr; };
    PictureClock pictureClock_;
    void startPictureClock(const VideoDeck* prepared);
    void notePicture(const VideoView& v, const VideoDeck* deck, bool full);
    void clearHold() { lastMainPixels_.reset(); lastMainTrack_.clear(); }
    bool videoWanted_ = false;
    double preparedVideoTimeoutMs_ = 10000;
    QSet<QString> muxedUrls_;
    VideoDeck* videoOf(SourceDeck* audio, const std::unique_ptr<VideoDeck>& separate) const;
    bool videoPlanar_ = true;
    QStringList videoCodecs_;
    OutputLead estimatedOutputLead() const;   // before the sink has played anything
    void sampleOutputLead();
    void logOutputLead(const OutputLead& l, bool force);
    void resolveAudibleReal();
    LeadSmoother lead_;
    std::atomic<int64_t> sinkInNs_{-1};   // the latest buffer into the sink: its start on the mixer's timeline
    double leadLoggedMs_ = -1, leadLogged_ = -1;
    GstElement* audioQueue_  = nullptr;
    PipeWireVolume* pwVolume_ = nullptr;   // fades the stream volume on PipeWire
    GstElement* audibleSink_ = nullptr;   // pulsesink or wasapi2sink, fakesink or autoaudiosink, or a bin of convert and sink
    GstElement* audibleReal_ = nullptr;   // the sink element in audibleSink_
    int videoSyncMs_ = 0;
};

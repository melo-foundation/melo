#pragma once
#include <string>
#include <vector>

// Finds a linked video's audio delay: the same music in the video file's own
// sound and in the track's audio, lined up by cross-correlation. Blocking;
// callers run it off the GUI thread.
namespace avsync {

constexpr int kRate = 8000;      // Hz, mono, what both sides are decoded to
constexpr int kEnvRate = 100;    // Hz, the onset envelope the coarse pass lines up

struct Match {
    bool ok = false;
    double offset = 0;   // s: video-file time minus track time for the same sound
    double score = 0;    // normalised correlation of the pick, 0..1
    std::string error;   // when !ok: "no audio", "no match", or the decoder's words
};

// Onset strength at kEnvRate: the rise in log energy over 20 ms windows.
std::vector<float> envelope(const std::vector<float>& pcm, int rate = kRate);

// `ref` is the track's sound from refStart s; `search` the video's from searchStart s;
// both at `rate`. Offsets within ±maxShift s of refStart - searchStart are tried.
Match correlate(const std::vector<float>& ref, double refStart,
                const std::vector<float>& search, double searchStart,
                double maxShift, int rate = kRate);

// Mono float PCM at `rate` from `uri`'s first audio stream, [0, untilSeconds).
// Empty with `error` set when there is no audio or it will not decode.
std::vector<float> decode(const std::string& uri, double untilSeconds, std::string* error, int rate = kRate);

// The whole job: a window of the track from about a third in, searched for in
// the video's first minutes. trackDuration 0 = unknown.
Match find(const std::string& trackAudioUri, const std::string& videoUri, double trackDuration);

}  // namespace avsync

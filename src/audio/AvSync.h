#pragma once
#include <atomic>
#include <optional>
#include <string>
#include <vector>
#include "SyncMap.h"

namespace avsync {

constexpr int kRate = 8000;
constexpr int kEnvRate = 100;

enum class Priority { Normal, Idle };

struct Match {
    bool ok = false;
    double offset = 0;
    double score = 0;
    std::string error;
};

std::vector<float> envelope(const std::vector<float>& pcm, int rate = kRate);

Match correlate(const std::vector<float>& ref, double refStart,
                const std::vector<float>& search, double searchStart,
                double maxShift, int rate = kRate, double around = 0);

std::vector<float> decode(const std::string& uri, double untilSeconds, std::string* error, int rate = kRate,
                          Priority priority = Priority::Normal, const std::atomic<bool>* cancel = nullptr);

Match find(const std::string& trackAudioUri, const std::string& videoUri, double trackDuration);

Match measureAt(const std::string& soundUri, const std::string& otherUri, double at, double duration,
                Priority priority = Priority::Idle, const std::atomic<bool>* cancel = nullptr, double around = 0);

struct MapResult {
    std::vector<SyncSegment> segments;
    double coverage = 0;
    std::string error;
    std::optional<double> unmatchedFrom;
};

MapResult buildMap(const std::vector<float>& song, const std::vector<float>& video, int rate = kRate);

MapResult mapUris(const std::string& songUri, const std::string& videoUri, double songDuration,
                  Priority priority = Priority::Idle, const std::atomic<bool>* cancel = nullptr, double maxVideo = 20 * 60);

int idleStreamThreads();
double lastDecodeBudget();

}

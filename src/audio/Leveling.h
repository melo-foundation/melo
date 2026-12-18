#pragma once
#include <algorithm>
#include <cmath>

enum class LevelMode { Off, Track, Album, Auto };
struct LevelInput { double loudness = NAN, peak = NAN, albumLoudness = NAN, albumPeak = NAN; bool albumRun = false; };

inline constexpr double kTargetQuiet = -19, kTargetNormal = -14, kTargetLoud = -11;
inline constexpr double kHeadroomDb = -1;
inline constexpr double kAssumedLufs = -12.40;
inline constexpr double kEstimateSeconds = 30, kEstimateReach = 90;
inline constexpr double kCorrectSeconds = 4;

inline double levelingCapped(double gainDb, double peak) {
    const bool known = std::isfinite(peak) && peak > 0;
    if (gainDb > 0) gainDb = known ? std::min(gainDb, std::max(0.0, kHeadroomDb - 20 * std::log10(peak))) : 0.0;
    return known && peak > 1 ? std::min(gainDb, -20 * std::log10(peak)) : gainDb;
}

inline bool hasAlbumLevels(const LevelInput& in) {
    return std::isfinite(in.albumLoudness) && std::isfinite(in.albumPeak);
}

inline double levelingGainDb(LevelMode mode, double targetLufs, const LevelInput& in) {
    if (mode == LevelMode::Off) return 0;
    const bool album = hasAlbumLevels(in) && (mode == LevelMode::Album || (mode == LevelMode::Auto && in.albumRun));
    const double loudness = album ? in.albumLoudness : in.loudness;
    const double l = std::isfinite(loudness) ? loudness : kAssumedLufs;
    return levelingCapped(targetLufs - l, album ? in.albumPeak : in.peak);
}

inline LevelInput switchedLevel(const LevelInput& playing, const LevelInput& fresh) {
    return std::isfinite(fresh.loudness) ? fresh : playing;
}

#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

class LoudnessMeter {
public:
    LoudnessMeter(int rate, int channels);
    void add(const float* interleaved, size_t frames);
    void reset();
    double integrated() const;
    double samplePeak() const;
    double seconds() const;
    int rate() const { return rate_; }
    int channels() const { return channels_; }

    using Biquad = std::array<double, 5>;
    static Biquad shelf(int rate);
    static Biquad highPass(int rate);

private:
    struct State { double x1 = 0, x2 = 0, y1 = 0, y2 = 0; };
    void closeStep();
    int rate_, channels_;
    Biquad shelf_, highPass_;
    std::vector<State> shelfState_, passState_;
    std::vector<double> stepSum_;
    std::array<double, 4> steps_{};
    size_t stepLength_, stepAt_ = 0, stepsDone_ = 0;
    uint64_t frames_ = 0;
    float peak_ = 0;
    std::vector<uint32_t> binCount_;
    std::vector<double> binEnergy_;
};

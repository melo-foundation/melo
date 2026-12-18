#include "LoudnessMeter.h"
#include <algorithm>
#include <cmath>

namespace {
constexpr double kAbsoluteGate = -70;
constexpr double kRelativeGate = -10;
constexpr double kBinWidth = 0.01;
constexpr int kBins = 10000;
constexpr int kStepsPerBlock = 4;

double loudnessOf(double energy) { return -0.691 + 10 * std::log10(energy); }
}

LoudnessMeter::Biquad LoudnessMeter::shelf(int rate) {
    const double f0 = 1681.974450955533, gainDb = 3.999843853973347, q = 0.7071752369554196;
    const double k = std::tan(M_PI * f0 / rate);
    const double vh = std::pow(10.0, gainDb / 20), vb = std::pow(vh, 0.4996667741545416);
    const double a0 = 1 + k / q + k * k;
    return {(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0,
            2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
}

LoudnessMeter::Biquad LoudnessMeter::highPass(int rate) {
    const double f0 = 38.13547087602444, q = 0.5003270373238773;
    const double k = std::tan(M_PI * f0 / rate);
    const double a0 = 1 + k / q + k * k;
    return {1, -2, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0};
}

LoudnessMeter::LoudnessMeter(int rate, int channels)
    : rate_(std::max(1, rate)), channels_(std::max(1, channels)), shelf_(shelf(rate_)), highPass_(highPass(rate_)),
      shelfState_(size_t(channels_)), passState_(size_t(channels_)), stepSum_(size_t(channels_), 0.0),
      stepLength_(size_t(std::max(1L, std::lround(rate_ * 0.1)))), binCount_(kBins, 0), binEnergy_(kBins, 0.0) {}

void LoudnessMeter::add(const float* in, size_t frames) {
    const auto [b0, b1, b2, a1, a2] = shelf_;
    const auto [c0, c1, c2, d1, d2] = highPass_;
    const size_t ch = size_t(channels_);
    frames_ += frames;
    while (frames > 0) {
        const size_t n = std::min(frames, stepLength_ - stepAt_);
        for (size_t c = 0; c < ch; ++c) {
            State s = shelfState_[c], p = passState_[c];
            double sum = 0;
            float peak = peak_;
            for (size_t i = 0; i < n; ++i) {
                const float x = in[i * ch + c];
                peak = std::max(peak, std::fabs(x));
                const double y = b0 * x + b1 * s.x1 + b2 * s.x2 - a1 * s.y1 - a2 * s.y2;
                s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
                const double z = c0 * y + c1 * p.x1 + c2 * p.x2 - d1 * p.y1 - d2 * p.y2;
                p.x2 = p.x1; p.x1 = y; p.y2 = p.y1; p.y1 = z;
                sum += z * z;
            }
            for (State* st : {&s, &p})
                for (double* v : {&st->x1, &st->x2, &st->y1, &st->y2})
                    if (std::fabs(*v) < 1e-20) *v = 0;
            shelfState_[c] = s;
            passState_[c] = p;
            stepSum_[c] += sum;
            peak_ = peak;
        }
        in += n * ch;
        frames -= n;
        stepAt_ += n;
        if (stepAt_ == stepLength_) closeStep();
    }
}

void LoudnessMeter::reset() {
    std::fill(shelfState_.begin(), shelfState_.end(), State{});
    std::fill(passState_.begin(), passState_.end(), State{});
    std::fill(stepSum_.begin(), stepSum_.end(), 0.0);
    steps_ = {};
    stepAt_ = stepsDone_ = 0;
    frames_ = 0;
    peak_ = 0;
    std::fill(binCount_.begin(), binCount_.end(), 0u);
    std::fill(binEnergy_.begin(), binEnergy_.end(), 0.0);
}

void LoudnessMeter::closeStep() {
    double e = 0;
    for (double& s : stepSum_) { e += s; s = 0; }
    if (channels_ == 1) e *= 2;
    steps_[stepsDone_ % kStepsPerBlock] = e;
    ++stepsDone_;
    stepAt_ = 0;
    if (stepsDone_ < kStepsPerBlock) return;
    double block = 0;
    for (const double s : steps_) block += s;
    block /= double(kStepsPerBlock * stepLength_);
    if (!(block > 0)) return;
    const double l = loudnessOf(block);
    if (l <= kAbsoluteGate) return;
    const int bin = std::min(kBins - 1, int((l - kAbsoluteGate) / kBinWidth));
    ++binCount_[size_t(bin)];
    binEnergy_[size_t(bin)] += block;
}

double LoudnessMeter::integrated() const {
    double energy = 0;
    uint64_t count = 0;
    for (int i = 0; i < kBins; ++i) { energy += binEnergy_[size_t(i)]; count += binCount_[size_t(i)]; }
    if (count == 0) return NAN;
    const double gate = loudnessOf(energy / double(count)) + kRelativeGate;
    const int from = std::max(0, int(std::ceil((gate - kAbsoluteGate) / kBinWidth - 0.5)));
    energy = 0;
    count = 0;
    for (int i = from; i < kBins; ++i) { energy += binEnergy_[size_t(i)]; count += binCount_[size_t(i)]; }
    return count ? loudnessOf(energy / double(count)) : NAN;
}

double LoudnessMeter::samplePeak() const { return peak_; }

double LoudnessMeter::seconds() const { return double(frames_) / rate_; }

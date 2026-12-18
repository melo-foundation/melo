#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>

struct OutputLead {
    double deck = 0;
    double mix = 0;
    double sink = 0;
    double device = 0;
    bool measured = false;
    double total() const { return deck + mix + sink; }
};

inline std::optional<double> sinkLeadSeconds(uint64_t nextSample, uint64_t heardNs, int rate) {
    if (rate <= 0 || nextSample == UINT64_MAX || heardNs == UINT64_MAX) return std::nullopt;
    const double lead = double(nextSample) / rate - double(heardNs) / 1e9;
    if (lead < -0.05 || lead > 3.0) return std::nullopt;
    return std::max(lead, 0.0);
}

class LeadSmoother {
public:
    void add(double v) { value_ = value_ ? *value_ + (v - *value_) * kStep : v; }
    void reset() { value_.reset(); }
    std::optional<double> value() const { return value_; }

private:
    static constexpr double kStep = 0.25;
    std::optional<double> value_;
};

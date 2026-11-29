#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>

// How far what is heard trails the position the picture is picked by, in seconds.
struct OutputLead {
    double deck = 0;     // the deck's position past its latest buffer out
    double mix = 0;      // out of the deck, not yet into the sink: mixer, effects, output queue
    double sink = 0;     // handed to the sink, not yet heard: its ring and the device
    double device = 0;   // the part of `sink` the ring buffer reports as in the device
    bool measured = false;
    double total() const { return deck + mix + sink; }
};

// A sink's lead: the samples it was handed less the samples its clock says were heard.
// The sink's clock already takes the device delay off. Empty when the numbers are not a lead.
inline std::optional<double> sinkLeadSeconds(uint64_t nextSample, uint64_t heardNs, int rate) {
    if (rate <= 0 || nextSample == UINT64_MAX || heardNs == UINT64_MAX) return std::nullopt;
    const double lead = double(nextSample) / rate - double(heardNs) / 1e9;
    if (lead < -0.05 || lead > 3.0) return std::nullopt;   // a ring restarted under the reading
    return std::max(lead, 0.0);
}

// Moves a quarter of the way to each new reading, so the picture does not jitter with it.
class LeadSmoother {
public:
    void add(double v) { value_ = value_ ? *value_ + (v - *value_) * kStep : v; }
    void reset() { value_.reset(); }
    std::optional<double> value() const { return value_; }

private:
    static constexpr double kStep = 0.25;
    std::optional<double> value_;
};

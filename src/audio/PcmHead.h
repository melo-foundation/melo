#pragma once
#include <QFile>
#include <QString>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <vector>

class PcmHead {
public:
    static constexpr int kRate = 48000;
    static constexpr double kJumpSeconds = 0.5;
    static constexpr double kLatestStart = 10;

    PcmHead(QString path, double seconds, double from = 0)
        : path_(std::move(path)), target_(int64_t(std::llround(std::max(0.0, seconds) * kRate))) {
        startFromLocked(from);
    }
    ~PcmHead() { abandon(); }
    PcmHead(const PcmHead&) = delete;
    PcmHead& operator=(const PcmHead&) = delete;

    const QString& path() const { return path_; }
    bool done() const { return done_.load(std::memory_order_acquire); }
    bool abandoned() const { return abandoned_.load(std::memory_order_acquire); }
    bool settled() const { return done() || abandoned(); }
    double startedAt() const { std::lock_guard<std::mutex> lk(m_); return startedAt_; }

    void push(const float* interleaved, size_t frames, int rate, int channels, double streamSeconds) {
        std::lock_guard<std::mutex> lk(m_);
        if (settledLocked() || frames == 0) return;
        if (!interleaved || rate <= 0 || channels <= 0) { dropLocked(); return; }
        if (!started_) {
            if (awaitFlush_ || streamSeconds < 0) return;
            if (streamSeconds + double(frames) / rate <= from_) return;
            if (streamSeconds > from_ + kJumpSeconds) { dropLocked(); return; }
            rate_ = rate;
            channels_ = channels;
            startedAt_ = streamSeconds;
            step_ = double(rate) / kRate;
            left_ = step_;
            started_ = true;
            if (!openLocked()) { dropLocked(); return; }
        } else {
            if (rate != rate_ || channels != channels_) { dropLocked(); return; }
            if (streamSeconds >= 0 && std::abs(streamSeconds - expected_) > kJumpSeconds) { dropLocked(); return; }
        }
        if (streamSeconds < 0) streamSeconds = expected_;
        expected_ = streamSeconds + double(frames) / rate;

        out_.clear();
        for (size_t f = 0; f < frames && written_ + int64_t(out_.size()) < target_; ++f) {
            const float* s = interleaved + f * size_t(channels);
            double x = 0;
            for (int c = 0; c < channels; ++c) x += s[c];
            take(x / channels);
        }
        const size_t room = size_t(target_ - written_);
        if (out_.size() > room) out_.resize(room);
        if (!out_.empty()) {
            if (std::fwrite(out_.data(), sizeof(int16_t), out_.size(), file_) != out_.size()) { dropLocked(); return; }
            written_ += int64_t(out_.size());
        }
        if (written_ >= target_) closeLocked();
    }

    void finish() {
        std::lock_guard<std::mutex> lk(m_);
        if (settledLocked()) return;
        if (written_ > 0) closeLocked();
        else dropLocked();
    }

    void startFrom(double from) {
        std::lock_guard<std::mutex> lk(m_);
        if (!settledLocked() && !started_) startFromLocked(from);
    }

    void flushed() {
        std::lock_guard<std::mutex> lk(m_);
        if (settledLocked()) return;
        if (started_) dropLocked();
        else awaitFlush_ = false;
    }

    void abandon() {
        std::lock_guard<std::mutex> lk(m_);
        if (!settledLocked()) dropLocked();
    }

private:
    void startFromLocked(double from) {
        from_ = std::max(0.0, from);
        awaitFlush_ = from_ > 0;
        if (from_ > kLatestStart) dropLocked();
    }

    void take(double x) {
        if (step_ == 1.0) { put(x); return; }
        if (step_ < 1.0) {
            if (!primed_) { prev_ = x; primed_ = true; pos_ = 0; }
            else {
                while (pos_ < 1.0) { put(prev_ + (x - prev_) * pos_); pos_ += step_; }
                pos_ -= 1.0;
                prev_ = x;
            }
            return;
        }
        const double w = std::min(1.0, left_);
        acc_ += x * w;
        weight_ += w;
        left_ -= w;
        if (left_ <= 1e-9) {
            put(acc_ / weight_);
            const double r = 1.0 - w;
            acc_ = x * r;
            weight_ = r;
            left_ = step_ - r;
        }
    }
    void put(double x) {
        out_.push_back(int16_t(std::lround(std::clamp(x, -1.0, 1.0) * 32767.0)));
    }

    bool settledLocked() const { return done_.load(std::memory_order_relaxed) || abandoned_.load(std::memory_order_relaxed); }

    bool openLocked() {
#ifdef _WIN32
        file_ = _wfopen(reinterpret_cast<const wchar_t*>(path_.utf16()), L"wbx");
#else
        file_ = std::fopen(QFile::encodeName(path_).constData(), "wbx");
#endif
        if (!file_) return false;
        created_ = true;
        const char blank[44] = {};
        return std::fwrite(blank, 1, sizeof blank, file_) == sizeof blank;
    }

    static void le32(unsigned char* p, uint32_t v) { for (int i = 0; i < 4; ++i) p[i] = (unsigned char)(v >> (8 * i)); }
    static void le16(unsigned char* p, uint16_t v) { p[0] = (unsigned char)v; p[1] = (unsigned char)(v >> 8); }

    void closeLocked() {
        const uint32_t bytes = uint32_t(written_ * 2);
        unsigned char h[44];
        std::memcpy(h, "RIFF", 4); le32(h + 4, 36 + bytes); std::memcpy(h + 8, "WAVEfmt ", 8);
        le32(h + 16, 16); le16(h + 20, 1); le16(h + 22, 1); le32(h + 24, kRate); le32(h + 28, kRate * 2);
        le16(h + 32, 2); le16(h + 34, 16); std::memcpy(h + 36, "data", 4); le32(h + 40, bytes);
        const bool ok = file_ && std::fseek(file_, 0, SEEK_SET) == 0 && std::fwrite(h, 1, sizeof h, file_) == sizeof h;
        const bool closed = file_ && std::fclose(file_) == 0;
        file_ = nullptr;
        if (!ok || !closed) { abandoned_.store(true, std::memory_order_release); QFile::remove(path_); return; }
        done_.store(true, std::memory_order_release);
    }

    void dropLocked() {
        if (file_) { std::fclose(file_); file_ = nullptr; }
        if (created_) QFile::remove(path_);
        abandoned_.store(true, std::memory_order_release);
    }

    const QString path_;
    const int64_t target_;
    mutable std::mutex m_;
    std::atomic<bool> done_{false}, abandoned_{false};
    std::FILE* file_ = nullptr;
    bool started_ = false;
    bool created_ = false;
    double from_ = 0;
    double startedAt_ = 0;
    bool awaitFlush_ = false;
    int rate_ = 0, channels_ = 0;
    double expected_ = 0;
    int64_t written_ = 0;
    std::vector<int16_t> out_;
    double step_ = 1.0;
    bool primed_ = false;
    double prev_ = 0, pos_ = 0;
    double acc_ = 0, weight_ = 0, left_ = 1.0;
};

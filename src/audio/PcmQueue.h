#pragma once
#include <mutex>
#include <deque>
#include <vector>
#include <cstddef>

class PcmQueue {
public:
    void push(const float* data, std::size_t floatCount) {
        std::lock_guard<std::mutex> lk(m_);
        chunks_.emplace_back(data, data + floatCount);
        while (chunks_.size() > kMaxChunks) chunks_.pop_front();
    }

    template <class F>
    void drain(F&& feed) {
        std::deque<std::vector<float>> local;
        {
            std::lock_guard<std::mutex> lk(m_);
            local.swap(chunks_);
        }
        while (local.size() > kMaxFeed) local.pop_front();
        for (auto& c : local) feed(c.data(), c.size());
    }

private:
    static constexpr std::size_t kMaxChunks = 32;
    static constexpr std::size_t kMaxFeed = 4;
    std::mutex m_;
    std::deque<std::vector<float>> chunks_;
};

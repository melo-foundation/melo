#pragma once
#include <memory>
#include <string>
#include <vector>
#include <cstddef>

class ProjectMWrapper {
public:
    ProjectMWrapper(int fbWidth, int fbHeight,
                    const std::string& presetDir, const std::string& dataDir);
    ~ProjectMWrapper();
    ProjectMWrapper(const ProjectMWrapper&) = delete;
    ProjectMWrapper& operator=(const ProjectMWrapper&) = delete;

    void resize(int fbWidth, int fbHeight);
    void renderFrame();
    void nextPreset();
    void prevPreset();
    void playPresetAt(int index);
    std::vector<std::string> presetPaths() const;
    int  lastSwitchedPreset() const;
    void feedPcm(const float* interleaved, std::size_t floatCount);
    int  playlistSize() const;
    bool ok() const;

    void setBeatSensitivity(float s);
    void setPresetDuration(double seconds);
    void setShuffle(bool on);
    void setPresetLocked(bool locked);

private:
    struct Impl;
    Impl* impl_ = nullptr;
};

#pragma once

#include <juce_core/juce_core.h>
#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_formats/juce_audio_formats.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace tekno {

constexpr double kDefaultSampleRate = 48000.0;
constexpr int kMaxSteps = 32;
constexpr int kSynthRows = 13; // semi 0..12
constexpr float kVelGain[4] = { 0.0f, 0.42f, 0.82f, 1.0f };

inline double stepDurationSec(double bpm, double swing, int stepIdx) noexcept {
    const double clampedBpm = std::max(40.0, std::min(300.0, bpm));
    const double base = 60.0 / clampedBpm / 4.0;
    const double swingAmt = (std::max(0.0, std::min(100.0, swing)) / 100.0) * 0.5;
    return (stepIdx % 2 == 0) ? base * (1.0 + swingAmt) : base * (1.0 - swingAmt);
}

inline double filterSliderToHz(double val) noexcept {
    return 180.0 * std::pow(100.0, val / 100.0);
}

inline double laneFilterSliderToHz(double val) noexcept {
    return 20.0 * std::pow(900.0, val / 100.0);
}

inline double laneResSliderToQ(double val) noexcept {
    return 0.7 + (val / 100.0) * 14.0;
}

inline double synthCutHz(double val) noexcept {
    return 40.0 * std::pow(18000.0 / 40.0, val / 100.0);
}

inline double synthTimeMs(double val) noexcept {
    const double x = val / 100.0;
    return 1.0 + x * x * x * 5000.0;
}

inline double synthLfoHz(double val) noexcept {
    return 0.1 * std::pow(200.0, val / 100.0);
}

inline double vocalHpfHz(double val) noexcept {
    return 20.0 * std::pow(150.0, val / 100.0);
}

inline double vocalLpfHz(double val) noexcept {
    return 300.0 * std::pow(60.0, val / 100.0);
}

inline double vocalResQ(double val) noexcept {
    return 0.7 + (val / 100.0) * 14.0;
}

struct SampleBufferData {
    std::string id;
    std::string label;
    std::string group = "perc";
    int choke = 0;
    float defaultVol = 0.9f;
    float defaultPitch = 0.0f;
    float defaultDelay = 0.0f;
    float defaultRev = 0.0f;
    double sampleRate = kDefaultSampleRate;
    std::vector<float> left;
    std::vector<float> right;
    bool isStereo = false;

    int numFrames() const noexcept { return static_cast<int>(left.size()); }
};

struct DrumTrackParam {
    std::string id;
    std::string group = "perc";
    int choke = 0;
    float defaultDelay = 0.0f;
    float defaultRev = 0.0f;
    float vol = 0.9f;
    float pitch = 0.0f;
    float decay = 100.0f;
    bool mute = false;
    bool solo = false;
    bool delayOn = false;
    bool revOn = false;
    bool inKit = true;
};

struct MasterFxState {
    double filter = 96.0;
    double res = 15.0;
    double drive = 18.0;
    double delay = 34.0;
    double reverb = 28.0;
    double master = 85.0;
};

struct SimpleSynthParams {
    std::string wave = "sawtooth";
    bool mono = false;
    int transpose = 0;
    int octave = 2;
    double detune = 0.0;
    double glide = 0.0;
    int uni = 1;
    double uniSpread = 25.0;
    std::string o2Wave = "sawtooth";
    int o2Semi = 0;
    double o2Fine = 7.0;
    double o2Level = 0.0;
    std::string ftype = "lowpass";
    double cutoff = 55.0;
    double res = 20.0;
    double fenv = 50.0;
    double drive = 15.0;
    double aA = 2.0, aD = 200.0, aS = 80.0, aR = 160.0;
    double fA = 2.0, fD = 260.0, fS = 0.0, fR = 120.0;
    std::string lfoShape = "sine";
    double lfoRate = 40.0;
    double lfoPitch = 0.0;
    double lfoFilter = 0.0;
    double lfoVol = 0.0;
    double vol = 75.0;
    double pan = 0.0;
    double dly = 35.0;
    double rev = 30.0;
};

struct SynthSeqState {
    bool enabled = false;
    int length = 16;
    double gate = 65.0;
    std::array<std::array<int, kMaxSteps>, kSynthRows> grid {};

    bool hasNotes() const noexcept {
        for (const auto& row : grid)
            for (int v : row)
                if (v > 0) return true;
        return false;
    }
};

struct DrumPattern {
    std::string name;
    std::unordered_map<std::string, std::array<int, kMaxSteps>> grid;
};

struct FrozenLoopData {
    std::string id;
    std::string name;
    std::string source = "simple";
    int steps = 16;
    double bpm = 132.0;
    float vol = 1.0f;
    bool mute = false;
    bool delayOn = false;
    bool revOn = false;
    std::shared_ptr<SampleBufferData> audio;
};

struct LaneFxState {
    double vol = 1.0;
    std::string filterType = "lowpass";
    double cutoff = 100.0;
    double res = 0.0;
    double dly = 0.0;
    double rev = 0.0;
};

struct DrumClipData {
    std::string id;
    std::string name;
    int stepsLen = 32;
    std::unordered_map<std::string, std::array<int, kMaxSteps>> grid;
};

struct ArrangementDrumRef {
    bool isEmpty = true;
    bool isClip = false;
    int bankIndex = 0;
    std::string clipId;
};

struct ArrangementState {
    int bars = 32;
    bool loopSong = false;
    std::vector<ArrangementDrumRef> drums;
    std::unordered_map<std::string, DrumClipData> drumClips;
    std::vector<int> liveSimple;
    std::vector<int> liveSurge;
    std::unordered_map<std::string, std::vector<int>> loops;
    std::unordered_map<std::string, LaneFxState> laneFx;
    std::unordered_map<std::string, bool> trackMute;
    std::unordered_map<std::string, bool> trackSolo;

    ArrangementState() {
        drums.resize(32);
        liveSimple.assign(32, 0);
        liveSurge.assign(32, 0);
    }

    int lastOccupiedBar() const noexcept {
        int last = -1;
        for (int b = 0; b < bars; ++b) {
            if (b < static_cast<int>(drums.size()) && !drums[b].isEmpty)
                last = std::max(last, b);
            if (b < static_cast<int>(liveSimple.size()) && liveSimple[b])
                last = std::max(last, b);
            if (b < static_cast<int>(liveSurge.size()) && liveSurge[b])
                last = std::max(last, b);
            for (const auto& [lid, lane] : loops) {
                if (b < static_cast<int>(lane.size()) && lane[b])
                    last = std::max(last, b);
            }
        }
        return last + 1;
    }

    bool isLaneAudible(const std::string& laneKey, const std::vector<std::string>& loopIds) const {
        auto hasSolo = [&](const std::string& k) {
            auto it = trackSolo.find(k);
            return it != trackSolo.end() && it->second;
        };
        auto isMuted = [&](const std::string& k) {
            auto it = trackMute.find(k);
            return it != trackMute.end() && it->second;
        };
        bool anySolo = hasSolo("drums") || hasSolo("live:simple") || hasSolo("live:surge");
        if (!anySolo) {
            for (const auto& lid : loopIds) {
                if (hasSolo(lid)) { anySolo = true; break; }
            }
        }
        if (anySolo)
            return hasSolo(laneKey) && !isMuted(laneKey);
        return !isMuted(laneKey);
    }
};

struct VocalFxState {
    double startPct = 0.0;
    double endPct = 1.0;
    bool loop = false;
    bool reverse = false;
    double pitch = 0.0;
    double fadeMs = 12.0;
    double drive = 0.0;
    double crush = 0.0;
    double ring = 0.0;
    double ringHz = 110.0;
    double hpf = 0.0;
    double lpf = 100.0;
    double res = 10.0;
    double gate = 0.0;
    int gateDiv = 16;
    double vol = 100.0;
    double dly = 20.0;
    double rev = 20.0;
    int loopSteps = 16;
};

struct SurgeMixState {
    double vol = 80.0;
    double dly = 25.0;
    double rev = 25.0;
    int octave = 3;
};

// Thread-safe binary WAV blob store for tekno-audio://blob/<id>
class TeknoBlobStore {
public:
    std::string put(std::vector<uint8_t> data) {
        std::lock_guard<std::mutex> lock(mutex_);
        const uint64_t idNum = nextId_++;
        std::string id = "b_" + std::to_string(idNum);
        blobs_[id] = std::move(data);
        order_.push_back(id);
        // Keep bounded memory (~64 blobs max)
        while (order_.size() > 64) {
            blobs_.erase(order_.front());
            order_.pop_front();
        }
        return id;
    }

    bool get(const std::string& id, std::vector<uint8_t>& out) const {
        std::lock_guard<std::mutex> lock(mutex_);
        auto it = blobs_.find(id);
        if (it == blobs_.end()) return false;
        out = it->second;
        return true;
    }

    void clear() {
        std::lock_guard<std::mutex> lock(mutex_);
        blobs_.clear();
        order_.clear();
    }

private:
    mutable std::mutex mutex_;
    std::unordered_map<std::string, std::vector<uint8_t>> blobs_;
    std::deque<std::string> order_;
    uint64_t nextId_ = 1;
};

// Lock-free-ish SPSC queue for pushing step/meter events from audio thread to 60Hz UI timer
struct StepEventData {
    int mode = 0; // 0 = pattern, 1 = arrangement
    int step = 0;
    int globalStep = 0;
    int bar = 0;
    uint32_t firedCount = 0;
    char firedPads[16][40] {};
};

template <typename T, size_t Capacity>
class SpscRing {
public:
    bool push(const T& item) noexcept {
        const size_t w = writeIdx_.load(std::memory_order_relaxed);
        const size_t next = (w + 1) % Capacity;
        if (next == readIdx_.load(std::memory_order_acquire))
            return false;
        buffer_[w] = item;
        writeIdx_.store(next, std::memory_order_release);
        return true;
    }

    bool pop(T& out) noexcept {
        const size_t r = readIdx_.load(std::memory_order_relaxed);
        if (r == writeIdx_.load(std::memory_order_acquire))
            return false;
        out = buffer_[r];
        readIdx_.store((r + 1) % Capacity, std::memory_order_release);
        return true;
    }

private:
    std::array<T, Capacity> buffer_ {};
    std::atomic<size_t> readIdx_ { 0 };
    std::atomic<size_t> writeIdx_ { 0 };
};

// Base64 & WAV encode/decode helpers
inline std::vector<uint8_t> decodeBase64(const std::string& b64) {
    // Strip optional data URI prefix
    std::string clean = b64;
    const auto comma = clean.find(',');
    if (comma != std::string::npos && comma < 64 && clean.find("base64") != std::string::npos)
        clean = clean.substr(comma + 1);

    juce::MemoryOutputStream mos;
    juce::Base64::convertFromBase64(mos, juce::String::fromUTF8(clean.c_str(), static_cast<int>(clean.size())));
    const auto* ptr = static_cast<const uint8_t*>(mos.getData());
    return std::vector<uint8_t>(ptr, ptr + mos.getDataSize());
}

inline std::vector<float> resampleLinear(const std::vector<float>& src, double srcRate, double dstRate) {
    if (src.empty() || srcRate <= 0.0 || dstRate <= 0.0 || std::abs(srcRate - dstRate) < 1.0)
        return src;
    const double ratio = srcRate / dstRate;
    const size_t outLen = std::max<size_t>(1, static_cast<size_t>(std::llround(src.size() / ratio)));
    std::vector<float> dst(outLen);
    for (size_t i = 0; i < outLen; ++i) {
        const double pos = i * ratio;
        const size_t i0 = static_cast<size_t>(pos);
        const size_t i1 = std::min(i0 + 1, src.size() - 1);
        const float frac = static_cast<float>(pos - i0);
        dst[i] = src[i0] + (src[i1] - src[i0]) * frac;
    }
    return dst;
}

inline std::shared_ptr<SampleBufferData> decodeWavToSample(
    const std::vector<uint8_t>& wavBytes,
    double targetSampleRate,
    const std::string& id = "",
    const std::string& label = "")
{
    if (wavBytes.empty()) return nullptr;
    juce::WavAudioFormat wav;
    auto mis = std::make_unique<juce::MemoryInputStream>(wavBytes.data(), wavBytes.size(), false);
    std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(mis.release(), true));
    if (!reader || reader->lengthInSamples <= 0) return nullptr;

    const int numSamples = static_cast<int>(reader->lengthInSamples);
    const int numCh = std::max(1, std::min(2, static_cast<int>(reader->numChannels)));
    juce::AudioBuffer<float> buf(numCh, numSamples);
    reader->read(&buf, 0, numSamples, 0, true, numCh > 1);

    auto out = std::make_shared<SampleBufferData>();
    out->id = id;
    out->label = label;
    out->sampleRate = targetSampleRate;
    out->isStereo = (numCh > 1);

    std::vector<float> rawL(buf.getReadPointer(0), buf.getReadPointer(0) + numSamples);
    out->left = resampleLinear(rawL, reader->sampleRate, targetSampleRate);
    if (numCh > 1) {
        std::vector<float> rawR(buf.getReadPointer(1), buf.getReadPointer(1) + numSamples);
        out->right = resampleLinear(rawR, reader->sampleRate, targetSampleRate);
    } else {
        out->right = out->left;
    }
    return out;
}

inline std::vector<uint8_t> encodeStereoWav16(
    const float* left,
    const float* right,
    int numFrames,
    double sampleRate = kDefaultSampleRate)
{
    std::vector<uint8_t> result;
    if (numFrames <= 0) numFrames = 1;
    const uint32_t dataSize = static_cast<uint32_t>(numFrames) * 2u * 2u;
    const uint32_t fileSize = 36u + dataSize;
    const uint32_t sr = static_cast<uint32_t>(std::llround(sampleRate));
    const uint32_t byteRate = sr * 4u;
    result.resize(44u + dataSize);

    auto writeU32 = [&](size_t off, uint32_t v) {
        result[off + 0] = static_cast<uint8_t>(v & 0xff);
        result[off + 1] = static_cast<uint8_t>((v >> 8) & 0xff);
        result[off + 2] = static_cast<uint8_t>((v >> 16) & 0xff);
        result[off + 3] = static_cast<uint8_t>((v >> 24) & 0xff);
    };
    auto writeU16 = [&](size_t off, uint16_t v) {
        result[off + 0] = static_cast<uint8_t>(v & 0xff);
        result[off + 1] = static_cast<uint8_t>((v >> 8) & 0xff);
    };

    std::memcpy(result.data() + 0, "RIFF", 4);
    writeU32(4, fileSize);
    std::memcpy(result.data() + 8, "WAVEfmt ", 8);
    writeU32(16, 16); // PCM
    writeU16(20, 1);  // linear PCM
    writeU16(22, 2);  // stereo
    writeU32(24, sr);
    writeU32(28, byteRate);
    writeU16(32, 4);  // block align
    writeU16(34, 16); // bits per sample
    std::memcpy(result.data() + 36, "data", 4);
    writeU32(40, dataSize);

    int16_t* pcm = reinterpret_cast<int16_t*>(result.data() + 44);
    for (int i = 0; i < numFrames; ++i) {
        const float l = left ? std::max(-1.0f, std::min(1.0f, left[i])) : 0.0f;
        const float r = right ? std::max(-1.0f, std::min(1.0f, right[i])) : 0.0f;
        pcm[i * 2 + 0] = static_cast<int16_t>(l < 0.0f ? l * 32768.0f : l * 32767.0f);
        pcm[i * 2 + 1] = static_cast<int16_t>(r < 0.0f ? r * 32768.0f : r * 32767.0f);
    }
    return result;
}

inline float computePeak(const float* left, const float* right, int numFrames) noexcept {
    float peak = 0.0f;
    for (int i = 0; i < numFrames; ++i) {
        if (left) peak = std::max(peak, std::abs(left[i]));
        if (right) peak = std::max(peak, std::abs(right[i]));
    }
    return peak;
}

} // namespace tekno

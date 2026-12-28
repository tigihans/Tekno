#pragma once

#include "TeknoTypes.h"

#include <array>
#include <cmath>
#include <random>
#include <string>
#include <unordered_map>
#include <vector>

namespace tekno {

struct StereoFrame {
    float l = 0.0f;
    float r = 0.0f;
};

class StereoBiquad {
public:
    enum class Type { Lowpass, Highpass, Bandpass, Lowshelf, Peaking };

    void setSampleRate(double sr) noexcept { sampleRate_ = std::max(8000.0, sr); }

    void configure(Type type, double freqHz, double q, double gainDb = 0.0) noexcept;
    void reset() noexcept { z1L_ = z2L_ = z1R_ = z2R_ = 0.0f; }

    inline StereoFrame process(float inL, float inR) noexcept {
        const float outL = b0_ * inL + z1L_;
        z1L_ = b1_ * inL - a1_ * outL + z2L_;
        z2L_ = b2_ * inL - a2_ * outL;

        const float outR = b0_ * inR + z1R_;
        z1R_ = b1_ * inR - a1_ * outR + z2R_;
        z2R_ = b2_ * inR - a2_ * outR;
        return { outL, outR };
    }

    static Type parseType(const std::string& s) noexcept {
        if (s == "highpass") return Type::Highpass;
        if (s == "bandpass") return Type::Bandpass;
        if (s == "lowshelf") return Type::Lowshelf;
        if (s == "peaking") return Type::Peaking;
        return Type::Lowpass;
    }

private:
    double sampleRate_ = kDefaultSampleRate;
    float b0_ = 1.0f, b1_ = 0.0f, b2_ = 0.0f;
    float a1_ = 0.0f, a2_ = 0.0f;
    float z1L_ = 0.0f, z2L_ = 0.0f;
    float z1R_ = 0.0f, z2R_ = 0.0f;
};

class KickPunchBus {
public:
    void prepare(double sampleRate) noexcept;
    void reset() noexcept;
    StereoFrame process(float inL, float inR) noexcept;

private:
    StereoBiquad subShelf_;
    StereoBiquad mudCut_;
    StereoBiquad smackPeak_;
    float softClipNorm_ = 1.0f;
};

class LaneStripBus {
public:
    void prepare(double sampleRate) noexcept;
    void reset() noexcept;
    void update(const LaneFxState& fx, bool audible) noexcept;

    // Adds bus output to master dry/delay/reverb accumulators
    void processAndRoute(
        float inL, float inR,
        float sendDlyL, float sendDlyR,
        float sendRevL, float sendRevR,
        float& dryL, float& dryR,
        float& dlyL, float& dlyR,
        float& revL, float& revR) noexcept;

private:
    double sampleRate_ = kDefaultSampleRate;
    StereoBiquad filter_;
    StereoBiquad::Type lastType_ = StereoBiquad::Type::Lowpass;
    double lastCutoff_ = -1.0;
    double lastRes_ = -1.0;
    float targetGain_ = 1.0f;
    float curGain_ = 1.0f;
    float dlySend_ = 0.0f;
    float revSend_ = 0.0f;
};

class DubDelayBus {
public:
    void prepare(double sampleRate);
    void reset() noexcept;
    void setParams(double bpm, double delayPct) noexcept;
    StereoFrame process(float inL, float inR) noexcept;

private:
    double sampleRate_ = kDefaultSampleRate;
    std::vector<float> bufL_;
    std::vector<float> bufR_;
    size_t writePos_ = 0;
    double curDelaySamples_ = 16000.0;
    double targetDelaySamples_ = 16000.0;
    float targetWet_ = 0.25f;
    float curWet_ = 0.25f;
    StereoBiquad bpFilter_;
};

// Dark Warehouse 8-channel Householder FDN reverb matched to the 2.2s LP warehouse IR profile
class WarehouseReverbBus {
public:
    void prepare(double sampleRate);
    void reset() noexcept;
    void setWet(double reverbPct) noexcept { targetWet_ = static_cast<float>((reverbPct / 100.0) * 0.8); }
    StereoFrame process(float inL, float inR) noexcept;

private:
    static constexpr int kNumLines = 8;
    double sampleRate_ = kDefaultSampleRate;
    std::array<std::vector<float>, kNumLines> lines_;
    std::array<size_t, kNumLines> pos_ {};
    std::array<float, kNumLines> lpState_ {};
    std::array<float, kNumLines> gains_ {};
    float targetWet_ = 0.22f;
    float curWet_ = 0.22f;
};

class MasterCompressor {
public:
    void prepare(double sampleRate) noexcept;
    void reset() noexcept { env_ = 0.0f; }
    StereoFrame process(float inL, float inR) noexcept;

private:
    double sampleRate_ = kDefaultSampleRate;
    float env_ = 0.0f;
    float attackCoeff_ = 0.0f;
    float releaseCoeff_ = 0.0f;
    float thresholdDb_ = -10.0f;
    float kneeDb_ = 6.0f;
    float ratio_ = 4.0f;
};

class MasterFxBus {
public:
    void prepare(double sampleRate);
    void reset() noexcept;
    void updateParams(const MasterFxState& fx, double bpm) noexcept;
    StereoFrame process(float dryL, float dryR, float dlyInL, float dlyInR, float revInL, float revInR) noexcept;

private:
    double sampleRate_ = kDefaultSampleRate;
    double lastFilter_ = -1.0;
    double lastRes_ = -1.0;
    float driveK_ = 0.0f;
    float driveNorm_ = 1.0f;
    float targetMaster_ = 0.85f;
    float curMaster_ = 0.85f;

    StereoBiquad masterFilter_;
    DubDelayBus delay_;
    WarehouseReverbBus reverb_;
    MasterCompressor comp_;
};

// ============================================================================
// Drum Sampler Voices
// ============================================================================
class DrumVoicePool {
public:
    static constexpr int kMaxVoices = 64;

    void prepare(double sampleRate) noexcept;
    void reset() noexcept;

    void trigger(
        const std::shared_ptr<SampleBufferData>& sample,
        const DrumTrackParam& track,
        int velLevel) noexcept;

    // Renders kick and non-kick sums separately for Kick Punch Bus routing
    void renderSample(
        float& kickL, float& kickR,
        float& otherL, float& otherR,
        float& dlyL, float& dlyR,
        float& revL, float& revR) noexcept;

private:
    struct Voice {
        bool active = false;
        std::shared_ptr<SampleBufferData> sample;
        double pos = 0.0;
        double rate = 1.0;
        float gain = 1.0f;
        float env = 1.0f;
        float envMult = 1.0f;
        bool hasDecay = false;
        bool choking = false;
        float chokeMult = 1.0f;
        int chokeGroup = 0;
        bool isKick = false;
        float dlySend = 0.0f;
        float revSend = 0.0f;
    };

    double sampleRate_ = kDefaultSampleRate;
    std::array<Voice, kMaxVoices> voices_;
    size_t nextVoice_ = 0;
};

// ============================================================================
// Simple Synth Engine (band-limited wavetables, unison, 24dB filter, ADSR, LFO)
// ============================================================================
class SimpleSynthEngine {
public:
    static constexpr int kMaxVoices = 16;
    static constexpr int kMaxUnison = 7;
    static constexpr int kTableSize = 2048;

    void prepare(double sampleRate);
    void reset() noexcept;
    void setParams(const SimpleSynthParams& p) noexcept { params_ = p; }
    const SimpleSynthParams& getParams() const noexcept { return params_; }

    int noteOn(int semi, float vel = 1.0f, int explicitMidi = -1, double autoGateSec = -1.0) noexcept;
    void noteOff(int semi, int explicitMidi = -1) noexcept;
    void allOff() noexcept;

    void renderSample(
        float& outL, float& outR,
        float& dlyL, float& dlyR,
        float& revL, float& revR) noexcept;

private:
    struct Voice {
        bool active = false;
        bool releasing = false;
        int voiceId = 0;
        int semi = 0;
        int midiNote = 60;
        double baseFreq = 261.63;
        double startFreq = 261.63;
        double glideElapsed = 0.0;
        double glideDur = 0.0;
        float vel = 1.0f;
        double autoGateRemaining = -1.0;

        int numUni = 1;
        std::array<double, kMaxUnison> o1Phase {};
        std::array<double, kMaxUnison> o2Phase {};
        std::array<float, kMaxUnison> o1DetuneCents {};
        std::array<float, kMaxUnison> o2DetuneCents {};

        double lfoPhase = 0.0;
        double elapsed = 0.0;

        float ampEnv = 0.0f;
        float fltEnv = 0.0f;
        bool ampInDecay = false;
        bool fltInDecay = false;

        StereoBiquad flt1;
        StereoBiquad flt2;
    };

    const float* getTable(const std::string& wave) const noexcept;
    static float lookupTable(const float* table, double phase) noexcept;
    static float evalLfo(const std::string& shape, double phase) noexcept;
    void buildTables();

    double sampleRate_ = kDefaultSampleRate;
    SimpleSynthParams params_;
    std::array<Voice, kMaxVoices> voices_;
    int nextVoiceId_ = 1;
    double lastFreq_ = 0.0;
    bool hasLastFreq_ = false;
    int filterUpdateCounter_ = 0;
    std::mt19937 rng_ { 1337u };

    std::array<float, kTableSize> sawTable_ {};
    std::array<float, kTableSize> sqrTable_ {};
    std::array<float, kTableSize> triTable_ {};
    std::array<float, kTableSize> sinTable_ {};
    float satNorm_ = 1.0f;
    bool tablesBuilt_ = false;
};

// ============================================================================
// Frozen Stereo Loop Player
// ============================================================================
class LoopPlayerPool {
public:
    void prepare(double sampleRate) noexcept { sampleRate_ = std::max(8000.0, sampleRate); }
    void reset() noexcept { active_.clear(); }

    void trigger(const std::string& id, const std::shared_ptr<SampleBufferData>& audio, double sourceBpm, double targetBpm, bool loopForever = false) noexcept;
    void stop(const std::string& id) noexcept;
    void stopAll() noexcept { active_.clear(); }

    struct ActiveInfo {
        std::string id;
        std::shared_ptr<SampleBufferData> audio;
        double pos = 0.0;
        double rate = 1.0;
        bool loopForever = false;
    };

    void advanceAndRender(
        const std::string& id,
        double currentBpm,
        float& outL, float& outR) noexcept;

    std::vector<std::string> activeIds() const;

private:
    double sampleRate_ = kDefaultSampleRate;
    std::unordered_map<std::string, ActiveInfo> active_;
};

// ============================================================================
// Vocal Lab FX Engine
// ============================================================================
class VocalFxEngine {
public:
    void prepare(double sampleRate) noexcept;
    void reset() noexcept;

    void start(const std::shared_ptr<SampleBufferData>& src, const VocalFxState& fx, double bpm);
    void updateFx(const VocalFxState& fx, double bpm) noexcept;
    void stop() noexcept { active_ = false; finished_ = false; }

    bool isActive() const noexcept { return active_; }
    bool consumeFinished() noexcept {
        bool f = finished_;
        finished_ = false;
        return f;
    }
    double getProgressPct() const noexcept;

    void renderSample(
        float& outL, float& outR,
        float& dlyL, float& dlyR,
        float& revL, float& revR) noexcept;

private:
    void buildCut(const std::shared_ptr<SampleBufferData>& src, const VocalFxState& fx);

    double sampleRate_ = kDefaultSampleRate;
    VocalFxState fx_;
    double bpm_ = 132.0;
    std::vector<float> cutL_;
    std::vector<float> cutR_;
    double pos_ = 0.0;
    double ringPhase_ = 0.0;
    double gatePhase_ = 0.0;
    bool active_ = false;
    bool finished_ = false;

    StereoBiquad hpf_;
    StereoBiquad lpf_;
};

// Utility to render Vocal Lab offline to a stereo buffer
std::vector<uint8_t> renderVocalOfflineWav(
    const std::shared_ptr<SampleBufferData>& src,
    const VocalFxState& fx,
    double bpm,
    const std::string& mode,
    int loopSteps,
    double sampleRate,
    double& outDurationSec);

} // namespace tekno

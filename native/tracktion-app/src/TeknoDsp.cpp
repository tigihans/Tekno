#include "TeknoDsp.h"

#include <algorithm>
#include <cmath>

namespace tekno {

namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kTwoPi = 6.28318530717958647692;
} // namespace

// ============================================================================
// StereoBiquad (Audio EQ Cookbook — exact match to Web Audio BiquadFilterNode)
// ============================================================================
void StereoBiquad::configure(Type type, double freqHz, double q, double gainDb) noexcept {
    const double sr = sampleRate_;
    const double f = std::max(10.0, std::min(sr * 0.48, freqHz));
    const double Q = std::max(0.05, q);
    const double w0 = kTwoPi * f / sr;
    const double cosW = std::cos(w0);
    const double sinW = std::sin(w0);
    const double alpha = sinW / (2.0 * Q);
    const double A = std::pow(10.0, gainDb / 40.0);

    double b0 = 1.0, b1 = 0.0, b2 = 0.0;
    double a0 = 1.0, a1 = 0.0, a2 = 0.0;

    switch (type) {
        case Type::Lowpass:
            b0 = (1.0 - cosW) * 0.5;
            b1 = 1.0 - cosW;
            b2 = (1.0 - cosW) * 0.5;
            a0 = 1.0 + alpha;
            a1 = -2.0 * cosW;
            a2 = 1.0 - alpha;
            break;
        case Type::Highpass:
            b0 = (1.0 + cosW) * 0.5;
            b1 = -(1.0 + cosW);
            b2 = (1.0 + cosW) * 0.5;
            a0 = 1.0 + alpha;
            a1 = -2.0 * cosW;
            a2 = 1.0 - alpha;
            break;
        case Type::Bandpass:
            b0 = alpha;
            b1 = 0.0;
            b2 = -alpha;
            a0 = 1.0 + alpha;
            a1 = -2.0 * cosW;
            a2 = 1.0 - alpha;
            break;
        case Type::Lowshelf: {
            const double twoSqrtAAlpha = 2.0 * std::sqrt(A) * alpha;
            b0 = A * ((A + 1.0) - (A - 1.0) * cosW + twoSqrtAAlpha);
            b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cosW);
            b2 = A * ((A + 1.0) - (A - 1.0) * cosW - twoSqrtAAlpha);
            a0 = (A + 1.0) + (A - 1.0) * cosW + twoSqrtAAlpha;
            a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cosW);
            a2 = (A + 1.0) + (A - 1.0) * cosW - twoSqrtAAlpha;
            break;
        }
        case Type::Peaking:
            b0 = 1.0 + alpha * A;
            b1 = -2.0 * cosW;
            b2 = 1.0 - alpha * A;
            a0 = 1.0 + alpha / A;
            a1 = -2.0 * cosW;
            a2 = 1.0 - alpha / A;
            break;
    }

    const double invA0 = 1.0 / std::max(1e-12, a0);
    b0_ = static_cast<float>(b0 * invA0);
    b1_ = static_cast<float>(b1 * invA0);
    b2_ = static_cast<float>(b2 * invA0);
    a1_ = static_cast<float>(a1 * invA0);
    a2_ = static_cast<float>(a2 * invA0);
}

// ============================================================================
// KickPunchBus
// ============================================================================
void KickPunchBus::prepare(double sampleRate) noexcept {
    subShelf_.setSampleRate(sampleRate);
    mudCut_.setSampleRate(sampleRate);
    smackPeak_.setSampleRate(sampleRate);
    subShelf_.configure(StereoBiquad::Type::Lowshelf, 72.0, 0.707, 4.0);
    mudCut_.configure(StereoBiquad::Type::Peaking, 230.0, 1.2, -2.5);
    smackPeak_.configure(StereoBiquad::Type::Peaking, 2400.0, 1.0, 2.8);
    softClipNorm_ = static_cast<float>(std::tanh(1.45));
    reset();
}

void KickPunchBus::reset() noexcept {
    subShelf_.reset();
    mudCut_.reset();
    smackPeak_.reset();
}

StereoFrame KickPunchBus::process(float inL, float inR) noexcept {
    auto s = subShelf_.process(inL * 1.12f, inR * 1.12f);
    s = mudCut_.process(s.l, s.r);
    s = smackPeak_.process(s.l, s.r);
    s.l = std::tanh(s.l * 1.45f) / softClipNorm_;
    s.r = std::tanh(s.r * 1.45f) / softClipNorm_;
    return s;
}

// ============================================================================
// LaneStripBus
// ============================================================================
void LaneStripBus::prepare(double sampleRate) noexcept {
    sampleRate_ = std::max(8000.0, sampleRate);
    filter_.setSampleRate(sampleRate_);
    filter_.configure(StereoBiquad::Type::Lowpass, 18000.0, 0.7);
    reset();
}

void LaneStripBus::reset() noexcept {
    filter_.reset();
    curGain_ = targetGain_;
}

void LaneStripBus::update(const LaneFxState& fx, bool audible) noexcept {
    auto type = (fx.filterType == "highpass") ? StereoBiquad::Type::Highpass : StereoBiquad::Type::Lowpass;
    if (type != lastType_ || std::abs(fx.cutoff - lastCutoff_) > 0.01 || std::abs(fx.res - lastRes_) > 0.01) {
        lastType_ = type;
        lastCutoff_ = fx.cutoff;
        lastRes_ = fx.res;
        filter_.configure(type, laneFilterSliderToHz(fx.cutoff), laneResSliderToQ(fx.res));
    }
    targetGain_ = audible ? static_cast<float>(fx.vol) : 0.0f;
    dlySend_ = static_cast<float>((fx.dly / 100.0) * 0.75);
    revSend_ = static_cast<float>((fx.rev / 100.0) * 0.75);
}

void LaneStripBus::processAndRoute(
    float inL, float inR,
    float sendDlyL, float sendDlyR,
    float sendRevL, float sendRevR,
    float& dryL, float& dryR,
    float& dlyL, float& dlyR,
    float& revL, float& revR) noexcept
{
    curGain_ += (targetGain_ - curGain_) * 0.01f;
    auto f = filter_.process(inL, inR);
    const float gL = f.l * curGain_;
    const float gR = f.r * curGain_;
    dryL += gL;
    dryR += gR;
    dlyL += gL * dlySend_ + sendDlyL * curGain_;
    dlyR += gR * dlySend_ + sendDlyR * curGain_;
    revL += gL * revSend_ + sendRevL * curGain_;
    revR += gR * revSend_ + sendRevR * curGain_;
}

// ============================================================================
// DubDelayBus
// ============================================================================
void DubDelayBus::prepare(double sampleRate) {
    sampleRate_ = std::max(8000.0, sampleRate);
    const size_t maxSamples = static_cast<size_t>(std::ceil(sampleRate_ * 2.1));
    bufL_.assign(maxSamples, 0.0f);
    bufR_.assign(maxSamples, 0.0f);
    writePos_ = 0;
    bpFilter_.setSampleRate(sampleRate_);
    bpFilter_.configure(StereoBiquad::Type::Bandpass, 1600.0, 0.7);
    curDelaySamples_ = std::min(static_cast<double>(maxSamples - 2), (60.0 / 132.0) * 0.75 * sampleRate_);
    targetDelaySamples_ = curDelaySamples_;
    reset();
}

void DubDelayBus::reset() noexcept {
    std::fill(bufL_.begin(), bufL_.end(), 0.0f);
    std::fill(bufR_.begin(), bufR_.end(), 0.0f);
    writePos_ = 0;
    bpFilter_.reset();
    curWet_ = targetWet_;
}

void DubDelayBus::setParams(double bpm, double delayPct) noexcept {
    const double dottedEighth = std::min(1.8, (60.0 / std::max(40.0, bpm)) * 0.75);
    const double maxS = static_cast<double>(std::max<size_t>(2, bufL_.size()) - 2);
    targetDelaySamples_ = std::max(1.0, std::min(maxS, dottedEighth * sampleRate_));
    targetWet_ = static_cast<float>((delayPct / 100.0) * 0.75);
}

StereoFrame DubDelayBus::process(float inL, float inR) noexcept {
    if (bufL_.empty()) return { 0.0f, 0.0f };
    curDelaySamples_ += (targetDelaySamples_ - curDelaySamples_) * 0.002;
    curWet_ += (targetWet_ - curWet_) * 0.005f;

    const size_t size = bufL_.size();
    double readPos = static_cast<double>(writePos_) - curDelaySamples_;
    while (readPos < 0.0) readPos += static_cast<double>(size);
    const size_t i0 = static_cast<size_t>(readPos) % size;
    const size_t i1 = (i0 + 1) % size;
    const float frac = static_cast<float>(readPos - std::floor(readPos));

    const float delL = bufL_[i0] + (bufL_[i1] - bufL_[i0]) * frac;
    const float delR = bufR_[i0] + (bufR_[i1] - bufR_[i0]) * frac;

    auto filt = bpFilter_.process(delL, delR);
    // Slight stereo ping-pong warmth
    bufL_[writePos_] = inL + filt.r * 0.44f;
    bufR_[writePos_] = inR + filt.l * 0.44f;
    writePos_ = (writePos_ + 1) % size;

    return { filt.l * curWet_, filt.r * curWet_ };
}

// ============================================================================
// WarehouseReverbBus (8-line dark warehouse FDN)
// ============================================================================
void WarehouseReverbBus::prepare(double sampleRate) {
    sampleRate_ = std::max(8000.0, sampleRate);
    // Prime-ratio delay lengths scaled around 48 kHz for lush warehouse tail (~2.2s decay)
    static constexpr int kBaseLens[kNumLines] = { 1499, 1789, 2111, 2473, 2861, 3313, 3769, 4219 };
    const double scale = sampleRate_ / 48000.0;
    for (int i = 0; i < kNumLines; ++i) {
        const size_t len = std::max<size_t>(64, static_cast<size_t>(std::llround(kBaseLens[i] * scale)));
        lines_[i].assign(len, 0.0f);
        pos_[i] = 0;
        lpState_[i] = 0.0f;
        // RT60 ~ 2.2s matching pow(1 - t/2.2, 2.7)
        const double delaySec = static_cast<double>(len) / sampleRate_;
        gains_[i] = static_cast<float>(std::pow(0.001, delaySec / 2.2));
    }
    reset();
}

void WarehouseReverbBus::reset() noexcept {
    for (int i = 0; i < kNumLines; ++i) {
        std::fill(lines_[i].begin(), lines_[i].end(), 0.0f);
        pos_[i] = 0;
        lpState_[i] = 0.0f;
    }
    curWet_ = targetWet_;
}

StereoFrame WarehouseReverbBus::process(float inL, float inR) noexcept {
    curWet_ += (targetWet_ - curWet_) * 0.005f;
    std::array<float, kNumLines> out {};
    float sum = 0.0f;
    for (int i = 0; i < kNumLines; ++i) {
        const float y = lines_[i][pos_[i]];
        // Dark warehouse lowpass coloration matching lp = lp * 0.62 + white * 0.38
        lpState_[i] = lpState_[i] * 0.62f + y * 0.38f;
        out[i] = lpState_[i];
        sum += out[i];
    }

    // Householder feedback matrix: y = x - (2/N) * sum(x)
    const float h = sum * (2.0f / static_cast<float>(kNumLines));
    float wetL = 0.0f;
    float wetR = 0.0f;
    for (int i = 0; i < kNumLines; ++i) {
        const float inj = (i & 1) ? inR : inL;
        lines_[i][pos_[i]] = (out[i] - h) * gains_[i] + inj * 0.25f;
        pos_[i] = (pos_[i] + 1) % lines_[i].size();
        if (i < 4) wetL += out[i];
        else wetR += out[i];
    }

    const float scale = 0.35f * curWet_;
    return { wetL * scale, wetR * scale };
}

// ============================================================================
// MasterCompressor
// ============================================================================
void MasterCompressor::prepare(double sampleRate) noexcept {
    sampleRate_ = std::max(8000.0, sampleRate);
    attackCoeff_ = static_cast<float>(std::exp(-1.0 / (0.020 * sampleRate_)));
    releaseCoeff_ = static_cast<float>(std::exp(-1.0 / (0.100 * sampleRate_)));
    env_ = 0.0f;
}

StereoFrame MasterCompressor::process(float inL, float inR) noexcept {
    const float detector = std::max(std::abs(inL), std::abs(inR));
    if (detector > env_)
        env_ = attackCoeff_ * env_ + (1.0f - attackCoeff_) * detector;
    else
        env_ = releaseCoeff_ * env_ + (1.0f - releaseCoeff_) * detector;

    const float envDb = 20.0f * std::log10(std::max(1e-6f, env_));
    const float halfKnee = kneeDb_ * 0.5f;
    float grDb = 0.0f;
    if (envDb > thresholdDb_ + halfKnee) {
        grDb = (thresholdDb_ - envDb) * (1.0f - 1.0f / ratio_);
    } else if (envDb > thresholdDb_ - halfKnee) {
        const float x = envDb - thresholdDb_ + halfKnee;
        grDb = -(1.0f - 1.0f / ratio_) * (x * x) / (2.0f * kneeDb_);
    }
    const float gain = std::pow(10.0f, grDb / 20.0f);
    return { inL * gain, inR * gain };
}

// ============================================================================
// MasterFxBus
// ============================================================================
void MasterFxBus::prepare(double sampleRate) {
    sampleRate_ = std::max(8000.0, sampleRate);
    masterFilter_.setSampleRate(sampleRate_);
    masterFilter_.configure(StereoBiquad::Type::Lowpass, 18000.0, 0.7);
    delay_.prepare(sampleRate_);
    reverb_.prepare(sampleRate_);
    comp_.prepare(sampleRate_);
    lastFilter_ = -1.0;
    lastRes_ = -1.0;
    reset();
}

void MasterFxBus::reset() noexcept {
    masterFilter_.reset();
    delay_.reset();
    reverb_.reset();
    comp_.reset();
    curMaster_ = targetMaster_;
}

void MasterFxBus::updateParams(const MasterFxState& fx, double bpm) noexcept {
    if (std::abs(fx.filter - lastFilter_) > 0.01 || std::abs(fx.res - lastRes_) > 0.01) {
        lastFilter_ = fx.filter;
        lastRes_ = fx.res;
        masterFilter_.configure(
            StereoBiquad::Type::Lowpass,
            filterSliderToHz(fx.filter),
            0.7 + (fx.res / 100.0) * 11.0);
    }
    const float k = static_cast<float>(fx.drive * 1.4);
    driveK_ = k;
    driveNorm_ = (k <= 0.0001f) ? 1.0f : static_cast<float>(std::tanh(1.0 + k * 0.08));
    delay_.setParams(bpm, fx.delay);
    reverb_.setWet(fx.reverb);
    targetMaster_ = static_cast<float>(fx.master / 100.0);
}

StereoFrame MasterFxBus::process(float dryL, float dryR, float dlyInL, float dlyInR, float revInL, float revInR) noexcept {
    // Drive waveshaper
    float xL = dryL;
    float xR = dryR;
    if (driveK_ > 0.0001f) {
        const float pre = 1.0f + driveK_ * 0.08f;
        xL = std::tanh(xL * pre) / driveNorm_;
        xR = std::tanh(xR * pre) / driveNorm_;
    }

    auto dly = delay_.process(dlyInL, dlyInR);
    auto rev = reverb_.process(revInL, revInR);

    auto f = masterFilter_.process(xL + dly.l + rev.l, xR + dly.r + rev.r);
    auto c = comp_.process(f.l, f.r);

    curMaster_ += (targetMaster_ - curMaster_) * 0.01f;
    return {
        std::max(-1.0f, std::min(1.0f, c.l * curMaster_)),
        std::max(-1.0f, std::min(1.0f, c.r * curMaster_))
    };
}

// ============================================================================
// DrumVoicePool
// ============================================================================
void DrumVoicePool::prepare(double sampleRate) noexcept {
    sampleRate_ = std::max(8000.0, sampleRate);
    reset();
}

void DrumVoicePool::reset() noexcept {
    for (auto& v : voices_) v = Voice {};
}

void DrumVoicePool::trigger(
    const std::shared_ptr<SampleBufferData>& sample,
    const DrumTrackParam& track,
    int velLevel) noexcept
{
    if (!sample || sample->numFrames() == 0) return;

    // Choke group handling (8 ms exponential fade-out)
    if (track.choke > 0) {
        const float chokeMult = static_cast<float>(std::exp(-1.0 / (0.008 * sampleRate_)));
        for (auto& v : voices_) {
            if (v.active && v.chokeGroup == track.choke) {
                v.choking = true;
                v.chokeMult = chokeMult;
            }
        }
    }

    Voice& v = voices_[nextVoice_];
    nextVoice_ = (nextVoice_ + 1) % kMaxVoices;

    v.active = true;
    v.sample = sample;
    v.pos = 0.0;
    v.rate = std::pow(2.0, static_cast<double>(track.pitch) / 12.0) * (sample->sampleRate / sampleRate_);
    const int vl = std::max(1, std::min(3, velLevel));
    v.gain = track.vol * kVelGain[vl];
    v.env = 1.0f;
    v.choking = false;
    v.chokeGroup = track.choke;
    v.isKick = (track.group == "kick");
    v.dlySend = track.delayOn ? std::max(0.28f, track.defaultDelay) : 0.0f;
    v.revSend = track.revOn ? std::max(0.25f, track.defaultRev) : 0.0f;

    if (track.decay < 99.5f) {
        const double decaySec = 0.02 + std::pow(track.decay / 100.0, 2.2) * 1.48;
        v.hasDecay = true;
        // Exponential ramp down to 0.0001 over decaySec
        v.envMult = static_cast<float>(std::pow(0.0001, 1.0 / std::max(1.0, decaySec * sampleRate_)));
    } else {
        v.hasDecay = false;
        v.envMult = 1.0f;
    }
}

void DrumVoicePool::renderSample(
    float& kickL, float& kickR,
    float& otherL, float& otherR,
    float& dlyL, float& dlyR,
    float& revL, float& revR) noexcept
{
    for (auto& v : voices_) {
        if (!v.active) continue;
        const int n = v.sample->numFrames();
        const int i0 = static_cast<int>(v.pos);
        if (i0 >= n) {
            v.active = false;
            continue;
        }
        const int i1 = std::min(i0 + 1, n - 1);
        const float frac = static_cast<float>(v.pos - i0);
        const float sL = v.sample->left[i0] + (v.sample->left[i1] - v.sample->left[i0]) * frac;
        const float sR = v.sample->right[i0] + (v.sample->right[i1] - v.sample->right[i0]) * frac;

        const float g = v.gain * v.env;
        const float outL = sL * g;
        const float outR = sR * g;

        if (v.isKick) {
            kickL += outL;
            kickR += outR;
        } else {
            otherL += outL;
            otherR += outR;
        }

        if (v.dlySend > 0.0f) {
            dlyL += outL * v.dlySend;
            dlyR += outR * v.dlySend;
        }
        if (v.revSend > 0.0f) {
            revL += outL * v.revSend;
            revR += outR * v.revSend;
        }

        v.pos += v.rate;
        if (v.hasDecay) {
            v.env *= v.envMult;
            if (v.env < 0.0001f) v.active = false;
        }
        if (v.choking) {
            v.env *= v.chokeMult;
            if (v.env < 0.0005f) v.active = false;
        }
    }
}

// ============================================================================
// SimpleSynthEngine
// ============================================================================
void SimpleSynthEngine::buildTables() {
    if (tablesBuilt_) return;
    const int harmonics = 64; // band-limited enough for crisp synth leads/basses without aliasing
    double maxSaw = 1e-6, maxSqr = 1e-6, maxTri = 1e-6;
    for (int i = 0; i < kTableSize; ++i) {
        const double ph = kTwoPi * i / kTableSize;
        sinTable_[i] = static_cast<float>(std::sin(ph));
        double saw = 0.0, sqr = 0.0, tri = 0.0;
        for (int k = 1; k <= harmonics; ++k) {
            const double s = std::sin(ph * k);
            saw += ((k % 2 ? 1.0 : -1.0) * -1.0) * (2.0 / kPi) * s / k;
            if (k % 2 == 1) {
                sqr += (4.0 / (kPi * k)) * s;
                const double sign = (((k - 1) / 2) % 2 == 1) ? -1.0 : 1.0;
                tri += (8.0 / (kPi * kPi * k * k)) * sign * s;
            }
        }
        sawTable_[i] = static_cast<float>(saw);
        sqrTable_[i] = static_cast<float>(sqr);
        triTable_[i] = static_cast<float>(tri);
        maxSaw = std::max(maxSaw, std::abs(saw));
        maxSqr = std::max(maxSqr, std::abs(sqr));
        maxTri = std::max(maxTri, std::abs(tri));
    }
    for (int i = 0; i < kTableSize; ++i) {
        sawTable_[i] /= static_cast<float>(maxSaw);
        sqrTable_[i] /= static_cast<float>(maxSqr);
        triTable_[i] /= static_cast<float>(maxTri);
    }
    satNorm_ = static_cast<float>(std::tanh(2.0));
    tablesBuilt_ = true;
}

const float* SimpleSynthEngine::getTable(const std::string& wave) const noexcept {
    if (wave == "square") return sqrTable_.data();
    if (wave == "triangle") return triTable_.data();
    if (wave == "sine") return sinTable_.data();
    return sawTable_.data();
}

float SimpleSynthEngine::lookupTable(const float* table, double phase) noexcept {
    double p = phase - std::floor(phase);
    const double idx = p * kTableSize;
    const int i0 = static_cast<int>(idx) & (kTableSize - 1);
    const int i1 = (i0 + 1) & (kTableSize - 1);
    const float frac = static_cast<float>(idx - std::floor(idx));
    return table[i0] + (table[i1] - table[i0]) * frac;
}

float SimpleSynthEngine::evalLfo(const std::string& shape, double phase) noexcept {
    const double p = phase - std::floor(phase);
    if (shape == "triangle") return static_cast<float>(p < 0.5 ? (p * 4.0 - 1.0) : (3.0 - p * 4.0));
    if (shape == "square") return p < 0.5 ? 1.0f : -1.0f;
    if (shape == "sawtooth") return static_cast<float>(p * 2.0 - 1.0);
    return static_cast<float>(std::sin(kTwoPi * p));
}

void SimpleSynthEngine::prepare(double sampleRate) {
    sampleRate_ = std::max(8000.0, sampleRate);
    buildTables();
    for (auto& v : voices_) {
        v.flt1.setSampleRate(sampleRate_);
        v.flt2.setSampleRate(sampleRate_);
    }
    reset();
}

void SimpleSynthEngine::reset() noexcept {
    for (auto& v : voices_) {
        v.active = false;
        v.releasing = false;
        v.flt1.reset();
        v.flt2.reset();
    }
    hasLastFreq_ = false;
}

int SimpleSynthEngine::noteOn(int semi, float vel, int explicitMidi, double autoGateSec) noexcept {
    if (params_.mono) {
        for (auto& v : voices_) {
            if (v.active) v.releasing = true;
        }
    }

    // Find free or oldest releasing voice
    Voice* slot = nullptr;
    for (auto& v : voices_) {
        if (!v.active) { slot = &v; break; }
    }
    if (!slot) {
        for (auto& v : voices_) {
            if (v.releasing) { slot = &v; break; }
        }
    }
    if (!slot) slot = &voices_[0];

    const int midi = (explicitMidi >= 0) ? explicitMidi : (12 * (params_.octave + 1) + semi + params_.transpose);
    const double freq = 440.0 * std::pow(2.0, (midi - 69) / 12.0);
    const double glideSec = std::pow(params_.glide / 100.0, 2.0) * 0.6;

    slot->active = true;
    slot->releasing = false;
    slot->voiceId = nextVoiceId_++;
    slot->semi = semi;
    slot->midiNote = midi;
    slot->baseFreq = freq;
    slot->startFreq = (glideSec > 0.001 && hasLastFreq_) ? lastFreq_ : freq;
    slot->glideElapsed = 0.0;
    slot->glideDur = glideSec;
    slot->vel = vel;
    slot->autoGateRemaining = autoGateSec;
    slot->numUni = std::max(1, std::min(kMaxUnison, params_.uni));
    slot->elapsed = 0.0;
    slot->lfoPhase = 0.0;
    slot->ampEnv = 0.0f;
    slot->fltEnv = 0.0f;
    slot->ampInDecay = false;
    slot->fltInDecay = false;
    slot->flt1.setSampleRate(sampleRate_);
    slot->flt2.setSampleRate(sampleRate_);
    slot->flt1.reset();
    slot->flt2.reset();

    const double spread = (params_.uniSpread / 100.0) * 50.0;
    std::uniform_real_distribution<double> dist(-3.0, 3.0);
    for (int i = 0; i < slot->numUni; ++i) {
        const double uniDetune = (slot->numUni > 1)
            ? spread * (static_cast<double>(i) / (slot->numUni - 1) * 2.0 - 1.0)
            : 0.0;
        slot->o1DetuneCents[i] = static_cast<float>(dist(rng_) + params_.detune + uniDetune);
        slot->o2DetuneCents[i] = static_cast<float>(dist(rng_) + params_.detune + params_.o2Fine + uniDetune);
        slot->o1Phase[i] = 0.0;
        slot->o2Phase[i] = 0.0;
    }

    lastFreq_ = freq;
    hasLastFreq_ = true;
    return slot->voiceId;
}

void SimpleSynthEngine::noteOff(int semi, int explicitMidi) noexcept {
    for (auto& v : voices_) {
        if (!v.active || v.releasing) continue;
        if (explicitMidi >= 0) {
            if (v.midiNote == explicitMidi) v.releasing = true;
        } else {
            if (v.semi == semi) v.releasing = true;
        }
    }
}

void SimpleSynthEngine::allOff() noexcept {
    for (auto& v : voices_) {
        if (v.active) v.releasing = true;
    }
}

void SimpleSynthEngine::renderSample(
    float& outL, float& outR,
    float& dlyL, float& dlyR,
    float& revL, float& revR) noexcept
{
    const auto& s = params_;
    const float* t1 = getTable(s.wave);
    const float* t2 = getTable(s.o2Wave);
    const double dt = 1.0 / sampleRate_;
    const double lfoInc = synthLfoHz(s.lfoRate) * dt;
    const double aA = std::max(0.004, synthTimeMs(s.aA) / 1000.0);
    const double aD = std::max(0.002, synthTimeMs(s.aD) / 1000.0);
    const double aR = std::max(0.004, synthTimeMs(s.aR) / 1000.0);
    const double fA = std::max(0.001, synthTimeMs(s.fA) / 1000.0);
    const double fD = std::max(0.002, synthTimeMs(s.fD) / 1000.0);
    const double fR = std::max(0.004, synthTimeMs(s.fR) / 1000.0);
    const float aS = static_cast<float>(s.aS / 100.0);
    const float fS = static_cast<float>(s.fS / 100.0);

    const float atkCoeff = static_cast<float>(1.0 - std::exp(-1.0 / ((aA / 3.5) * sampleRate_)));
    const float decCoeff = static_cast<float>(1.0 - std::exp(-1.0 / ((aD / 4.0) * sampleRate_)));
    const float relCoeff = static_cast<float>(1.0 - std::exp(-1.0 / ((aR / 4.0) * sampleRate_)));
    const float fDecCoeff = static_cast<float>(1.0 - std::exp(-1.0 / ((fD / 4.0) * sampleRate_)));
    const float fRelCoeff = static_cast<float>(1.0 - std::exp(-1.0 / ((fR / 4.0) * sampleRate_)));

    const float drivePre = static_cast<float>(0.4 + (s.drive / 100.0) * 2.2);
    const float compGain = static_cast<float>((1.0 / (0.7 + (s.drive / 100.0) * 0.6)) * (1.0 + (s.res / 100.0) * 0.5));
    const float o2Lvl = static_cast<float>(s.o2Level / 100.0);
    const double o2Ratio = std::pow(2.0, s.o2Semi / 12.0);
    const double baseCut = synthCutHz(s.cutoff);
    const double fAmtCents = (s.fenv / 100.0) * 6000.0;
    const auto ftype = StereoBiquad::parseType(s.ftype);
    const double fQ = (ftype == StereoBiquad::Type::Bandpass)
        ? (0.7 + (s.res / 100.0) * 10.0)
        : (0.5 + (s.res / 100.0) * 7.0);

    const float outGain = static_cast<float>(s.vol / 100.0);
    const float pan = static_cast<float>(s.pan / 100.0);
    const float panL = std::sqrt(std::max(0.0f, 0.5f * (1.0f - pan))) * 1.41421356f;
    const float panR = std::sqrt(std::max(0.0f, 0.5f * (1.0f + pan))) * 1.41421356f;
    const float dlyAmt = static_cast<float>(s.dly / 100.0);
    const float revAmt = static_cast<float>(s.rev / 100.0);

    const bool updateFilter = ((filterUpdateCounter_++ & 7) == 0);
    float sumL = 0.0f;
    float sumR = 0.0f;

    for (auto& v : voices_) {
        if (!v.active) continue;

        if (!v.releasing && v.autoGateRemaining >= 0.0) {
            v.autoGateRemaining -= dt;
            if (v.autoGateRemaining <= 0.0) v.releasing = true;
        }

        // Glide
        double curFreq = v.baseFreq;
        if (v.glideDur > 0.001 && v.glideElapsed < v.glideDur) {
            const double frac = v.glideElapsed / v.glideDur;
            curFreq = v.startFreq * std::pow(v.baseFreq / std::max(1.0, v.startFreq), frac);
            v.glideElapsed += dt;
        }

        // LFO
        const float lfo = evalLfo(s.lfoShape, v.lfoPhase);
        v.lfoPhase += lfoInc;
        if (v.lfoPhase >= 1.0) v.lfoPhase -= 1.0;

        const double lfoPitchCents = lfo * (s.lfoPitch / 100.0) * 100.0;
        const double lfoFiltCents = lfo * (s.lfoFilter / 100.0) * 2400.0;
        const float trem = 1.0f - static_cast<float>(s.lfoVol / 200.0) + lfo * static_cast<float>(s.lfoVol / 200.0);

        // Oscillators
        const float uniNorm = 1.0f / std::sqrt(static_cast<float>(v.numUni));
        float oscSum = 0.0f;
        for (int i = 0; i < v.numUni; ++i) {
            const double f1 = curFreq * std::pow(2.0, (v.o1DetuneCents[i] + lfoPitchCents) / 1200.0);
            oscSum += lookupTable(t1, v.o1Phase[i]);
            v.o1Phase[i] += f1 * dt;
            if (v.o1Phase[i] >= 1.0) v.o1Phase[i] -= 1.0;

            if (o2Lvl > 0.001f) {
                const double f2 = curFreq * o2Ratio * std::pow(2.0, (v.o2DetuneCents[i] + lfoPitchCents) / 1200.0);
                oscSum += lookupTable(t2, v.o2Phase[i]) * o2Lvl;
                v.o2Phase[i] += f2 * dt;
                if (v.o2Phase[i] >= 1.0) v.o2Phase[i] -= 1.0;
            }
        }
        oscSum *= uniNorm;

        // Pre-filter tanh drive
        float x = std::tanh(oscSum * drivePre * 2.0f) / satNorm_;

        // Filter envelope
        if (v.releasing) {
            v.fltEnv += (0.0f - v.fltEnv) * fRelCoeff;
        } else if (!v.fltInDecay) {
            v.fltEnv += static_cast<float>(dt / fA);
            if (v.fltEnv >= 1.0f) { v.fltEnv = 1.0f; v.fltInDecay = true; }
        } else {
            v.fltEnv += (fS - v.fltEnv) * fDecCoeff;
        }

        if (updateFilter || v.elapsed < dt * 2.0) {
            const double totalCents = v.fltEnv * fAmtCents + lfoFiltCents;
            const double modCut = std::max(20.0, std::min(sampleRate_ * 0.46, baseCut * std::pow(2.0, totalCents / 1200.0)));
            v.flt1.configure(ftype, modCut, fQ);
            v.flt2.configure(ftype, modCut, fQ);
        }

        auto f1Out = v.flt1.process(x, x);
        auto f2Out = v.flt2.process(f1Out.l, f1Out.r);
        x = f2Out.l * compGain;

        // Amp envelope
        const float peak = 0.4f * v.vel;
        if (v.releasing) {
            v.ampEnv += (0.0f - v.ampEnv) * relCoeff;
            if (v.ampEnv < 0.0002f && v.elapsed > 0.01) {
                v.active = false;
                continue;
            }
        } else {
            if (v.elapsed < aA) {
                v.ampEnv += (peak - v.ampEnv) * atkCoeff;
            } else {
                v.ampEnv += (peak * aS - v.ampEnv) * decCoeff;
            }
        }

        const float sample = x * v.ampEnv * trem * outGain;
        sumL += sample * panL;
        sumR += sample * panR;
        v.elapsed += dt;
    }

    outL += sumL;
    outR += sumR;
    if (dlyAmt > 0.0001f) {
        dlyL += sumL * dlyAmt;
        dlyR += sumR * dlyAmt;
    }
    if (revAmt > 0.0001f) {
        revL += sumL * revAmt;
        revR += sumR * revAmt;
    }
}

// ============================================================================
// LoopPlayerPool
// ============================================================================
void LoopPlayerPool::trigger(
    const std::string& id,
    const std::shared_ptr<SampleBufferData>& audio,
    double sourceBpm,
    double targetBpm,
    bool loopForever) noexcept
{
    if (!audio || audio->numFrames() == 0) return;
    ActiveInfo info;
    info.id = id;
    info.audio = audio;
    info.pos = 0.0;
    const double bpmRatio = (sourceBpm > 1.0) ? (targetBpm / sourceBpm) : 1.0;
    info.rate = bpmRatio * (audio->sampleRate / sampleRate_);
    info.loopForever = loopForever;
    active_[id] = std::move(info);
}

void LoopPlayerPool::stop(const std::string& id) noexcept {
    active_.erase(id);
}

void LoopPlayerPool::advanceAndRender(const std::string& id, double currentBpm, float& outL, float& outR) noexcept {
    auto it = active_.find(id);
    if (it == active_.end()) return;
    auto& info = it->second;
    if (!info.audio || info.audio->numFrames() == 0) {
        active_.erase(it);
        return;
    }
    const int n = info.audio->numFrames();
    const int i0 = static_cast<int>(info.pos);
    if (i0 >= n) {
        if (info.loopForever) {
            info.pos = std::fmod(info.pos, static_cast<double>(n));
        } else {
            active_.erase(it);
            return;
        }
    }
    const int idx0 = static_cast<int>(info.pos) % n;
    const int idx1 = (idx0 + 1) % n;
    const float frac = static_cast<float>(info.pos - std::floor(info.pos));
    outL += info.audio->left[idx0] + (info.audio->left[idx1] - info.audio->left[idx0]) * frac;
    outR += info.audio->right[idx0] + (info.audio->right[idx1] - info.audio->right[idx0]) * frac;
    info.pos += info.rate;
    if (info.pos >= static_cast<double>(n)) {
        if (info.loopForever) info.pos = std::fmod(info.pos, static_cast<double>(n));
        else active_.erase(it);
    }
}

std::vector<std::string> LoopPlayerPool::activeIds() const {
    std::vector<std::string> ids;
    ids.reserve(active_.size());
    for (const auto& [k, _] : active_) ids.push_back(k);
    return ids;
}

// ============================================================================
// VocalFxEngine
// ============================================================================
void VocalFxEngine::prepare(double sampleRate) noexcept {
    sampleRate_ = std::max(8000.0, sampleRate);
    hpf_.setSampleRate(sampleRate_);
    lpf_.setSampleRate(sampleRate_);
    reset();
}

void VocalFxEngine::reset() noexcept {
    hpf_.reset();
    lpf_.reset();
    ringPhase_ = 0.0;
    gatePhase_ = 0.0;
}

void VocalFxEngine::buildCut(const std::shared_ptr<SampleBufferData>& src, const VocalFxState& fx) {
    cutL_.clear();
    cutR_.clear();
    if (!src || src->numFrames() == 0) return;

    const int total = src->numFrames();
    const double sPct = std::max(0.0, std::min(0.99, fx.startPct));
    const double ePct = std::max(sPct + 0.01, std::min(1.0, fx.endPct));
    const int sIdx = std::max(0, std::min(total - 2, static_cast<int>(std::floor(sPct * total))));
    const int eIdx = std::max(sIdx + 1, std::min(total, static_cast<int>(std::floor(ePct * total))));
    const int len = eIdx - sIdx;

    cutL_.resize(len);
    cutR_.resize(len);
    const int fadeSamples = std::min(len / 2, static_cast<int>(std::llround((std::max(0.0, fx.fadeMs) / 1000.0) * src->sampleRate)));
    for (int i = 0; i < len; ++i) {
        const int idx = fx.reverse ? (eIdx - 1 - i) : (sIdx + i);
        cutL_[i] = src->left[idx];
        cutR_[i] = src->right[idx];
    }
    for (int i = 0; i < fadeSamples; ++i) {
        const float g = static_cast<float>(i) / std::max(1, fadeSamples);
        cutL_[i] *= g;
        cutR_[i] *= g;
        cutL_[len - 1 - i] *= g;
        cutR_[len - 1 - i] *= g;
    }
}

void VocalFxEngine::start(const std::shared_ptr<SampleBufferData>& src, const VocalFxState& fx, double bpm) {
    fx_ = fx;
    bpm_ = bpm;
    buildCut(src, fx);
    pos_ = 0.0;
    ringPhase_ = 0.0;
    gatePhase_ = 0.0;
    finished_ = false;
    active_ = !cutL_.empty();
    reset();
    updateFx(fx, bpm);
}

void VocalFxEngine::updateFx(const VocalFxState& fx, double bpm) noexcept {
    fx_ = fx;
    bpm_ = bpm;
    hpf_.configure(StereoBiquad::Type::Highpass, vocalHpfHz(fx.hpf), vocalResQ(fx.res));
    lpf_.configure(StereoBiquad::Type::Lowpass, vocalLpfHz(fx.lpf), vocalResQ(fx.res));
}

double VocalFxEngine::getProgressPct() const noexcept {
    if (!active_ || cutL_.empty()) return -1.0;
    const double frac = std::max(0.0, std::min(1.0, pos_ / static_cast<double>(cutL_.size())));
    return fx_.reverse
        ? fx_.endPct - frac * (fx_.endPct - fx_.startPct)
        : fx_.startPct + frac * (fx_.endPct - fx_.startPct);
}

void VocalFxEngine::renderSample(
    float& outL, float& outR,
    float& dlyL, float& dlyR,
    float& revL, float& revR) noexcept
{
    if (!active_ || cutL_.empty()) return;
    const int n = static_cast<int>(cutL_.size());
    const double rate = std::pow(2.0, fx_.pitch / 12.0);
    const int i0 = static_cast<int>(pos_);
    if (i0 >= n) {
        if (fx_.loop) {
            pos_ = std::fmod(pos_, static_cast<double>(n));
        } else {
            active_ = false;
            finished_ = true;
            return;
        }
    }
    const int idx0 = std::min(static_cast<int>(pos_), n - 1);
    const int idx1 = std::min(idx0 + 1, n - 1);
    const float frac = static_cast<float>(pos_ - std::floor(pos_));
    float l = cutL_[idx0] + (cutL_[idx1] - cutL_[idx0]) * frac;
    float r = cutR_[idx0] + (cutR_[idx1] - cutR_[idx0]) * frac;
    pos_ += rate;
    if (pos_ >= static_cast<double>(n)) {
        if (fx_.loop) pos_ = std::fmod(pos_, static_cast<double>(n));
        else { active_ = false; finished_ = true; }
    }

    // Drive (asymmetric tanh)
    const float driveAmt = static_cast<float>(std::max(0.0, std::min(100.0, fx_.drive)) / 100.0);
    if (driveAmt > 0.001f) {
        const float pre = 1.0f + driveAmt * 4.5f;
        const float k = 1.0f + driveAmt * 14.0f;
        const float norm = std::tanh(k);
        const float post = 1.0f / (1.0f + driveAmt * 0.45f);
        auto shape = [&](float x) {
            const float p = std::max(-1.0f, std::min(1.0f, x * pre));
            return (std::tanh(p * k + (p > 0.0f ? driveAmt * 0.12f : 0.0f)) / norm) * post;
        };
        l = shape(l);
        r = shape(r);
    }

    // Bit crush (12-bit -> 2.5-bit)
    const float crushAmt = static_cast<float>(std::max(0.0, std::min(100.0, fx_.crush)) / 100.0);
    if (crushAmt > 0.001f) {
        const float bits = 12.0f - crushAmt * 9.5f;
        const float levels = std::max(4.0f, std::round(std::pow(2.0f, bits)));
        const float half = levels * 0.5f;
        l = std::max(-1.0f, std::min(1.0f, std::round(l * half) / half));
        r = std::max(-1.0f, std::min(1.0f, std::round(r * half) / half));
    }

    // Ring modulation
    const float ringAmt = static_cast<float>(fx_.ring / 100.0);
    if (ringAmt > 0.001f) {
        const float ringMod = (1.0f - ringAmt) + ringAmt * static_cast<float>(std::sin(kTwoPi * ringPhase_));
        ringPhase_ += fx_.ringHz / sampleRate_;
        if (ringPhase_ >= 1.0) ringPhase_ -= 1.0;
        l *= ringMod;
        r *= ringMod;
    }

    // HPF -> LPF
    auto f = hpf_.process(l, r);
    f = lpf_.process(f.l, f.r);

    // BPM square gate
    const float gateAmt = static_cast<float>(fx_.gate / 100.0);
    float gMul = 1.0f;
    if (gateAmt > 0.001f) {
        const double gateFreq = (std::max(40.0, bpm_) / 60.0) * (fx_.gateDiv == 8 ? 2.0 : 4.0);
        const float sq = gatePhase_ < 0.5 ? 1.0f : -1.0f;
        gatePhase_ += gateFreq / sampleRate_;
        if (gatePhase_ >= 1.0) gatePhase_ -= 1.0;
        gMul = (1.0f - gateAmt * 0.5f) + (gateAmt * 0.5f) * sq;
    }

    const float vol = static_cast<float>(fx_.vol / 100.0) * gMul;
    const float oL = f.l * vol;
    const float oR = f.r * vol;
    outL += oL;
    outR += oR;
    dlyL += oL * static_cast<float>(fx_.dly / 100.0);
    dlyR += oR * static_cast<float>(fx_.dly / 100.0);
    revL += oL * static_cast<float>(fx_.rev / 100.0);
    revR += oR * static_cast<float>(fx_.rev / 100.0);
}

std::vector<uint8_t> renderVocalOfflineWav(
    const std::shared_ptr<SampleBufferData>& src,
    const VocalFxState& fx,
    double bpm,
    const std::string& mode,
    int loopSteps,
    double sampleRate,
    double& outDurationSec)
{
    if (!src || src->numFrames() == 0) {
        outDurationSec = 0.0;
        return encodeStereoWav16(nullptr, nullptr, 1, sampleRate);
    }

    VocalFxState localFx = fx;
    double durSec = 0.0;
    if (mode == "loop") {
        localFx.loop = true;
        durSec = (60.0 / std::max(40.0, bpm) / 4.0) * std::max(1, loopSteps);
    } else {
        localFx.loop = false;
        const double cutFrac = std::max(0.01, localFx.endPct - localFx.startPct);
        const double rawSec = (src->numFrames() * cutFrac) / src->sampleRate;
        durSec = std::max(0.05, rawSec / std::pow(2.0, localFx.pitch / 12.0));
    }

    const int numFrames = std::max(1, static_cast<int>(std::ceil(durSec * sampleRate)));
    std::vector<float> bufL(numFrames, 0.0f);
    std::vector<float> bufR(numFrames, 0.0f);

    VocalFxEngine eng;
    eng.prepare(sampleRate);
    eng.start(src, localFx, bpm);

    for (int i = 0; i < numFrames; ++i) {
        float dL = 0.0f, dR = 0.0f, rL = 0.0f, rR = 0.0f;
        eng.renderSample(bufL[i], bufR[i], dL, dR, rL, rR);
    }

    outDurationSec = static_cast<double>(numFrames) / sampleRate;
    return encodeStereoWav16(bufL.data(), bufR.data(), numFrames, sampleRate);
}

} // namespace tekno

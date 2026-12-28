#include "TeknoEngineHost.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>

namespace te = tracktion::engine;

namespace tekno {

const char* TeknoRackPlugin::xmlTypeName = "tekno_rack_host";

TeknoRackPlugin::TeknoRackPlugin(te::PluginCreationInfo info)
    : te::Plugin(info)
{
}

TeknoRackPlugin::~TeknoRackPlugin() {
    notifyListenersOfDeletion();
}

void TeknoRackPlugin::initialise(const te::PluginInitialisationInfo& info) {
    sampleRate_ = info.sampleRate > 0.0 ? info.sampleRate : kDefaultSampleRate;
    if (auto* h = host_.load(std::memory_order_acquire))
        h->setAudioSampleRate(sampleRate_);
}

void TeknoRackPlugin::applyToBuffer(const te::PluginRenderContext& fc) {
    if (!fc.destBuffer || fc.bufferNumSamples <= 0)
        return;

    const int start = fc.bufferStartSample;
    const int num = fc.bufferNumSamples;
    const int numCh = fc.destBuffer->getNumChannels();
    for (int ch = 0; ch < numCh; ++ch)
        fc.destBuffer->clear(ch, start, num);

    float* outL = numCh > 0 ? fc.destBuffer->getWritePointer(0, start) : nullptr;
    float* outR = numCh > 1 ? fc.destBuffer->getWritePointer(1, start) : nullptr;

    if (auto* h = host_.load(std::memory_order_acquire))
        h->processAudioBlock(outL, outR, num);
}

// ============================================================================
// JSON helpers
// ============================================================================
juce::var TeknoEngineHost::makeOk() {
    auto* obj = new juce::DynamicObject();
    obj->setProperty("ok", true);
    return juce::var(obj);
}

juce::var TeknoEngineHost::makeErr(const juce::String& msg) {
    auto* obj = new juce::DynamicObject();
    obj->setProperty("ok", false);
    obj->setProperty("error", msg);
    return juce::var(obj);
}

namespace {
double getNumProp(const juce::var& v, const char* key, double fallback) {
    if (auto* obj = v.getDynamicObject()) {
        if (obj->hasProperty(key)) {
            const auto& pv = obj->getProperty(key);
            if (pv.isDouble() || pv.isInt() || pv.isInt64()) return static_cast<double>(pv);
            if (pv.isString()) return pv.toString().getDoubleValue();
        }
    }
    return fallback;
}

bool getBoolProp(const juce::var& v, const char* key, bool fallback) {
    if (auto* obj = v.getDynamicObject()) {
        if (obj->hasProperty(key)) {
            const auto& pv = obj->getProperty(key);
            if (pv.isBool()) return static_cast<bool>(pv);
            if (pv.isInt() || pv.isDouble()) return static_cast<double>(pv) != 0.0;
        }
    }
    return fallback;
}

std::string getStrProp(const juce::var& v, const char* key, const std::string& fallback) {
    if (auto* obj = v.getDynamicObject()) {
        if (obj->hasProperty(key)) {
            const auto& pv = obj->getProperty(key);
            if (pv.isString()) return pv.toString().toStdString();
        }
    }
    return fallback;
}

void parseDrumGridObject(const juce::var& gridVar, std::unordered_map<std::string, std::array<int, kMaxSteps>>& outGrid) {
    outGrid.clear();
    auto* obj = gridVar.getDynamicObject();
    if (!obj) return;
    const auto& props = obj->getProperties();
    for (int i = 0; i < props.size(); ++i) {
        const std::string tid = props.getName(i).toString().toStdString();
        const auto& rowVar = props.getValueAt(i);
        if (!rowVar.isArray()) continue;
        std::array<int, kMaxSteps> row {};
        const int n = std::min(kMaxSteps, rowVar.size());
        for (int s = 0; s < n; ++s)
            row[s] = std::max(0, std::min(3, static_cast<int>(rowVar[s])));
        outGrid[tid] = row;
    }
}

int consecutiveDrumRun(const ArrangementState& arr, int bar, const ArrangementDrumRef& ref) {
    int run = 0;
    for (int i = bar - 1; i >= 0 && i < static_cast<int>(arr.drums.size()); --i) {
        const auto& prev = arr.drums[i];
        if (prev.isEmpty != ref.isEmpty || prev.isClip != ref.isClip) break;
        if (ref.isClip && prev.clipId != ref.clipId) break;
        if (!ref.isClip && prev.bankIndex != ref.bankIndex) break;
        ++run;
    }
    return run;
}

int consecutiveBinaryRun(const std::vector<int>& lane, int bar) {
    int run = 0;
    for (int i = bar - 1; i >= 0 && i < static_cast<int>(lane.size()) && lane[i]; --i)
        ++run;
    return run;
}

} // namespace

SimpleSynthParams TeknoEngineHost::parseSimpleSynthParams(const juce::var& v, const SimpleSynthParams& base) {
    SimpleSynthParams s = base;
    if (!v.getDynamicObject()) return s;
    s.wave = getStrProp(v, "wave", s.wave);
    s.mono = getBoolProp(v, "mono", s.mono);
    s.transpose = static_cast<int>(std::llround(getNumProp(v, "transpose", s.transpose)));
    s.octave = static_cast<int>(std::llround(getNumProp(v, "octave", s.octave)));
    s.detune = getNumProp(v, "detune", s.detune);
    s.glide = getNumProp(v, "glide", s.glide);
    s.uni = std::max(1, std::min(7, static_cast<int>(std::llround(getNumProp(v, "uni", s.uni)))));
    s.uniSpread = getNumProp(v, "uniSpread", s.uniSpread);
    s.o2Wave = getStrProp(v, "o2Wave", s.o2Wave);
    s.o2Semi = static_cast<int>(std::llround(getNumProp(v, "o2Semi", s.o2Semi)));
    s.o2Fine = getNumProp(v, "o2Fine", s.o2Fine);
    s.o2Level = getNumProp(v, "o2Level", s.o2Level);
    s.ftype = getStrProp(v, "ftype", s.ftype);
    s.cutoff = getNumProp(v, "cutoff", s.cutoff);
    s.res = getNumProp(v, "res", s.res);
    s.fenv = getNumProp(v, "fenv", s.fenv);
    s.drive = getNumProp(v, "drive", s.drive);
    s.aA = getNumProp(v, "aA", s.aA);
    s.aD = getNumProp(v, "aD", s.aD);
    s.aS = getNumProp(v, "aS", s.aS);
    s.aR = getNumProp(v, "aR", s.aR);
    s.fA = getNumProp(v, "fA", s.fA);
    s.fD = getNumProp(v, "fD", s.fD);
    s.fS = getNumProp(v, "fS", s.fS);
    s.fR = getNumProp(v, "fR", s.fR);
    s.lfoShape = getStrProp(v, "lfoShape", s.lfoShape);
    s.lfoRate = getNumProp(v, "lfoRate", s.lfoRate);
    s.lfoPitch = getNumProp(v, "lfoPitch", s.lfoPitch);
    s.lfoFilter = getNumProp(v, "lfoFilter", s.lfoFilter);
    s.lfoVol = getNumProp(v, "lfoVol", s.lfoVol);
    s.vol = getNumProp(v, "vol", s.vol);
    s.pan = getNumProp(v, "pan", s.pan);
    s.dly = getNumProp(v, "dly", s.dly);
    s.rev = getNumProp(v, "rev", s.rev);
    return s;
}

VocalFxState TeknoEngineHost::parseVocalFx(const juce::var& v, const VocalFxState& base) {
    VocalFxState fx = base;
    if (!v.getDynamicObject()) return fx;
    fx.startPct = std::max(0.0, std::min(0.99, getNumProp(v, "startPct", fx.startPct)));
    fx.endPct = std::max(fx.startPct + 0.01, std::min(1.0, getNumProp(v, "endPct", fx.endPct)));
    fx.loop = getBoolProp(v, "loop", fx.loop);
    fx.reverse = getBoolProp(v, "reverse", fx.reverse);
    fx.pitch = getNumProp(v, "pitch", fx.pitch);
    fx.fadeMs = getNumProp(v, "fadeMs", fx.fadeMs);
    fx.drive = getNumProp(v, "drive", fx.drive);
    fx.crush = getNumProp(v, "crush", fx.crush);
    fx.ring = getNumProp(v, "ring", fx.ring);
    fx.ringHz = getNumProp(v, "ringHz", fx.ringHz);
    fx.hpf = getNumProp(v, "hpf", fx.hpf);
    fx.lpf = getNumProp(v, "lpf", fx.lpf);
    fx.res = getNumProp(v, "res", fx.res);
    fx.gate = getNumProp(v, "gate", fx.gate);
    fx.gateDiv = static_cast<int>(getNumProp(v, "gateDiv", fx.gateDiv)) == 8 ? 8 : 16;
    fx.vol = getNumProp(v, "vol", fx.vol);
    fx.dly = getNumProp(v, "dly", fx.dly);
    fx.rev = getNumProp(v, "rev", fx.rev);
    fx.loopSteps = static_cast<int>(getNumProp(v, "loopSteps", fx.loopSteps));
    return fx;
}

LaneFxState TeknoEngineHost::parseLaneFx(const juce::var& v, const LaneFxState& base) {
    LaneFxState fx = base;
    if (!v.getDynamicObject()) return fx;
    fx.vol = std::max(0.0, std::min(1.5, getNumProp(v, "vol", fx.vol)));
    fx.filterType = (getStrProp(v, "filterType", fx.filterType) == "highpass") ? "highpass" : "lowpass";
    fx.cutoff = std::max(0.0, std::min(100.0, getNumProp(v, "cutoff", fx.cutoff)));
    fx.res = std::max(0.0, std::min(100.0, getNumProp(v, "res", fx.res)));
    fx.dly = std::max(0.0, std::min(100.0, getNumProp(v, "dly", fx.dly)));
    fx.rev = std::max(0.0, std::min(100.0, getNumProp(v, "rev", fx.rev)));
    return fx;
}

SynthSeqState TeknoEngineHost::parseSynthSeq(const juce::var& v, const SynthSeqState& base) {
    SynthSeqState seq = base;
    if (!v.getDynamicObject()) return seq;
    seq.enabled = getBoolProp(v, "enabled", seq.enabled);
    const int len = static_cast<int>(getNumProp(v, "length", seq.length));
    seq.length = (len == 8 || len == 16 || len == 32) ? len : 16;
    seq.gate = std::max(20.0, std::min(95.0, getNumProp(v, "gate", seq.gate)));
    if (auto* obj = v.getDynamicObject()) {
        if (obj->hasProperty("grid")) {
            const auto& gridVar = obj->getProperty("grid");
            if (gridVar.isArray()) {
                for (int r = 0; r < kSynthRows; ++r) {
                    seq.grid[r].fill(0);
                    if (r < gridVar.size() && gridVar[r].isArray()) {
                        const int cols = std::min(kMaxSteps, gridVar[r].size());
                        for (int s = 0; s < cols; ++s) {
                            const int val = static_cast<int>(gridVar[r][s]);
                            seq.grid[r][s] = (val == 1 || val == 2) ? val : 0;
                        }
                    }
                }
            }
        }
    }
    return seq;
}

// ============================================================================
// Construction & Teardown
// ============================================================================
TeknoEngineHost::TeknoEngineHost(bool headless)
    : headless_(headless)
{
    masterFxBus_.prepare(sampleRate_);
    kickPunchBus_.prepare(sampleRate_);
    drumPool_.prepare(sampleRate_);
    simpleSynth_.prepare(sampleRate_);
    loopPool_.prepare(sampleRate_);
    vocalEngine_.prepare(sampleRate_);
    surgeScratchL_.assign(4096, 0.0f);
    surgeScratchR_.assign(4096, 0.0f);

    ensureLaneStripLocked("drums");
    ensureLaneStripLocked("live:simple");
    ensureLaneStripLocked("live:surge");
    masterFxBus_.updateParams(masterFx_, bpm_);

    if (!headless_) {
        initTracktionEngine();
        refreshMidiDevices(false);
    }
}

TeknoEngineHost::~TeknoEngineHost() {
    {
        std::lock_guard<std::mutex> lock(midiMutex_);
        for (auto& mi : midiInputs_)
            if (mi) mi->stop();
        midiInputs_.clear();
    }

    if (engine_) {
        engine_->getDeviceManager().deviceManager.removeAudioCallback(this);
    }

    if (edit_) {
        edit_->getTransport().stop(false, false);
        edit_.reset();
    }
    engine_.reset();

    if (tempEditFile_.existsAsFile())
        tempEditFile_.deleteFile();

    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        if (surgeInst_ && surgeApi_.destroy) {
            surgeApi_.destroy(surgeInst_);
            surgeInst_ = nullptr;
        }
    }
    surgeApi_.unload();
}

void TeknoEngineHost::initTracktionEngine() {
    engine_ = std::make_unique<te::Engine>("TEkno Sequencer");
    engine_->getPluginManager().createBuiltInType<TeknoRackPlugin>();

    auto& dm = engine_->getDeviceManager();
    dm.initialise(2, 2);
    if (auto* dev = dm.deviceManager.getCurrentAudioDevice()) {
        const double sr = dev->getCurrentSampleRate();
        if (sr > 0.0) setAudioSampleRate(sr);
    }

    tempEditFile_ = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getChildFile("tekno_live_" + juce::String(juce::Time::currentTimeMillis()) + ".tracktionedit");
    edit_ = te::createEmptyEdit(*engine_, tempEditFile_);
    edit_->playInStopEnabled = true;
    syncTempoToTracktion(bpm_);

    if (auto track = edit_->insertNewAudioTrack(te::TrackInsertPoint(nullptr, nullptr), nullptr)) {
        auto plugin = edit_->getPluginCache().createNewPlugin(TeknoRackPlugin::xmlTypeName, {});
        if (auto* rack = dynamic_cast<TeknoRackPlugin*>(plugin.get())) {
            rack->setHost(this);
            track->pluginList.insertPlugin(plugin, 0, nullptr);
        }
    }

    edit_->getTransport().ensureContextAllocated();
    edit_->restartPlayback();
}

void TeknoEngineHost::syncTempoToTracktion(double bpm) {
    if (!edit_) return;
    if (auto* tempo = edit_->tempoSequence.getTempo(0)) {
        tempo->setBpm(std::max(40.0, std::min(300.0, bpm)));
    }
}

void TeknoEngineHost::setAudioSampleRate(double sr) noexcept {
    if (sr <= 0.0) return;
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (std::abs(sr - sampleRate_) < 1.0) return;
    sampleRate_ = sr;
    masterFxBus_.prepare(sr);
    kickPunchBus_.prepare(sr);
    drumPool_.prepare(sr);
    simpleSynth_.prepare(sr);
    loopPool_.prepare(sr);
    vocalEngine_.prepare(sr);
    for (auto& [_, bus] : laneBuses_) bus.prepare(sr);
    masterFxBus_.updateParams(masterFx_, bpm_);
}

void TeknoEngineHost::pushEvent(const juce::var& evt) {
    std::lock_guard<std::mutex> lock(eventMutex_);
    eventQueue_.push_back(evt);
}

std::vector<juce::var> TeknoEngineHost::drainEvents() {
    std::vector<juce::var> out;

    // Drain lock-free step events from audio thread
    StepEventData stepEvt;
    while (stepQueue_.pop(stepEvt)) {
        auto* obj = new juce::DynamicObject();
        obj->setProperty("type", "step");
        obj->setProperty("mode", stepEvt.mode == 1 ? "arrangement" : "pattern");
        obj->setProperty("step", stepEvt.step);
        obj->setProperty("globalStep", stepEvt.globalStep);
        obj->setProperty("bar", stepEvt.bar);
        juce::Array<juce::var> pads;
        for (uint32_t i = 0; i < stepEvt.firedCount && i < 16; ++i)
            pads.add(juce::String(stepEvt.firedPads[i]));
        obj->setProperty("firedPads", pads);
        out.emplace_back(obj);
    }

    // Check transport stop event
    if (pendingStopEvent_.exchange(false, std::memory_order_acq_rel)) {
        auto* obj = new juce::DynamicObject();
        obj->setProperty("type", "transportStopped");
        std::lock_guard<std::mutex> lock(stateMutex_);
        obj->setProperty("mode", pendingStopMode_ == 1 ? "arrangement" : "pattern");
        if (!pendingStopBlobUrl_.empty()) {
            obj->setProperty("recordedBlobUrl", juce::String(pendingStopBlobUrl_));
            obj->setProperty("durationSec", pendingStopDuration_);
            pendingStopBlobUrl_.clear();
            pendingStopDuration_ = 0.0;
        }
        out.emplace_back(obj);
    }

    // Check vocal play progress
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        if (vocalEngine_.isActive()) {
            vocalWasPlaying_ = true;
            auto* obj = new juce::DynamicObject();
            obj->setProperty("type", "vocalPlayProgress");
            obj->setProperty("pct", vocalEngine_.getProgressPct());
            out.emplace_back(obj);
        } else if (vocalEngine_.consumeFinished() || vocalWasPlaying_) {
            vocalWasPlaying_ = false;
            auto* obj = new juce::DynamicObject();
            obj->setProperty("type", "vocalPlayProgress");
            obj->setProperty("pct", juce::var());
            obj->setProperty("ended", true);
            out.emplace_back(obj);
        }
    }

    // Recorder meter at ~30 fps while armed
    if (recArmed_) {
        const double nowMs = juce::Time::getMillisecondCounterHiRes();
        const double last = lastMeterEmitMs_.load(std::memory_order_relaxed);
        if (nowMs - last >= 33.0) {
            lastMeterEmitMs_.store(nowMs, std::memory_order_relaxed);
            auto* obj = new juce::DynamicObject();
            obj->setProperty("type", "recorderMeter");
            obj->setProperty("peak", static_cast<double>(recPeak_.exchange(0.0f, std::memory_order_relaxed)));
            obj->setProperty("clip", recClip_.exchange(false, std::memory_order_relaxed));
            obj->setProperty("elapsedSec", recElapsedSec_.load(std::memory_order_relaxed));
            out.emplace_back(obj);
        }
    }

    // Drain general events (MIDI, etc.)
    {
        std::lock_guard<std::mutex> lock(eventMutex_);
        for (auto& e : eventQueue_) out.push_back(std::move(e));
        eventQueue_.clear();
    }

    return out;
}

bool TeknoEngineHost::getBlob(const std::string& blobId, std::vector<uint8_t>& outBytes) const {
    return blobs_.get(blobId, outBytes);
}

// ============================================================================
// Factory Sample Loader
// ============================================================================
void TeknoEngineHost::loadFactorySamplesIfNeeded() {
    if (factorySamplesLoaded_) return;

    const juce::File samplesFile("/Users/johannesweisstanner/Documents/tekno/apps/sequencer/samples.js");
    if (!samplesFile.existsAsFile()) return;

    const juce::String raw = samplesFile.loadFileAsString();
    const int startIdx = raw.indexOfChar('[');
    const int endIdx = raw.lastIndexOfChar(']');
    if (startIdx < 0 || endIdx <= startIdx) return;

    const juce::var parsed = juce::JSON::parse(raw.substring(startIdx, endIdx + 1));
    if (!parsed.isArray()) return;

    for (int i = 0; i < parsed.size(); ++i) {
        const auto& entry = parsed[i];
        if (!entry.getDynamicObject()) continue;
        const std::string id = getStrProp(entry, "id", "");
        const std::string label = getStrProp(entry, "label", id);
        const std::string group = getStrProp(entry, "group", "perc");
        const int choke = static_cast<int>(getNumProp(entry, "choke", 0));
        const float vol = static_cast<float>(getNumProp(entry, "vol", 0.9));
        const float pitch = static_cast<float>(getNumProp(entry, "pitch", 0.0));
        const float delay = static_cast<float>(getNumProp(entry, "delay", 0.0));
        const float rev = static_cast<float>(getNumProp(entry, "rev", 0.0));
        const std::string b64 = getStrProp(entry, "b64", "");
        if (id.empty() || b64.empty()) continue;

        auto bytes = decodeBase64(b64);
        auto sample = decodeWavToSample(bytes, sampleRate_, id, label);
        if (!sample) continue;

        sample->group = group;
        sample->choke = choke;
        sample->defaultVol = vol;
        sample->defaultPitch = pitch;
        sample->defaultDelay = delay;
        sample->defaultRev = rev;
        samples_[id] = sample;

        if (tracks_.find(id) == tracks_.end()) {
            DrumTrackParam tp;
            tp.id = id;
            tp.group = group;
            tp.choke = choke;
            tp.defaultDelay = delay;
            tp.defaultRev = rev;
            tp.vol = vol;
            tp.pitch = pitch;
            tp.decay = 100.0f;
            tp.delayOn = delay > 0.14f;
            tp.revOn = rev > 0.18f;
            tp.inKit = true;
            tracks_[id] = tp;
        }
    }

    if (bank_.empty()) {
        DrumPattern p;
        p.name = "A1 · Driving";
        auto setSteps = [&](const std::string& id, std::initializer_list<std::pair<int, int>> steps) {
            std::array<int, kMaxSteps> row {};
            for (const auto& [s, v] : steps) row[s] = v;
            p.grid[id] = row;
        };
        setSteps("oven_kick_1", { {0,3},{4,2},{8,3},{12,2},{16,3},{20,2},{24,3},{28,2} });
        setSteps("toilet_snare", { {4,2},{12,2},{20,2},{28,3} });
        setSteps("hihat_closed", { {2,2},{6,2},{7,1},{10,2},{14,2},{15,1},{18,2},{22,2},{23,1},{26,2},{30,2},{31,1} });
        setSteps("click_sharp", { {1,2},{7,2},{13,2},{17,2},{23,2},{29,3} });
        bank_.push_back(std::move(p));
    }

    factorySamplesLoaded_ = !samples_.empty();
}

// ============================================================================
// Lane Strip Management
// ============================================================================
void TeknoEngineHost::ensureLaneStripLocked(const std::string& laneKey) {
    if (laneBuses_.find(laneKey) == laneBuses_.end()) {
        LaneStripBus bus;
        bus.prepare(sampleRate_);
        laneBuses_[laneKey] = bus;
    }
}

void TeknoEngineHost::updateAllLaneStripsLocked() {
    std::vector<std::string> loopIds;
    loopIds.reserve(loops_.size());
    for (const auto& [id, _] : loops_) loopIds.push_back(id);

    auto syncOne = [&](const std::string& key, const LaneFxState* customBase = nullptr) {
        ensureLaneStripLocked(key);
        LaneFxState fx;
        auto it = arr_.laneFx.find(key);
        if (it != arr_.laneFx.end()) fx = it->second;
        else if (customBase) fx = *customBase;
        const bool audible = arr_.isLaneAudible(key, loopIds);
        laneBuses_[key].update(fx, audible);
    };

    syncOne("drums");
    syncOne("live:simple");
    syncOne("live:surge");
    for (const auto& [id, loop] : loops_) {
        LaneFxState base;
        base.vol = loop.vol;
        base.dly = loop.delayOn ? 45.0 : 0.0;
        base.rev = loop.revOn ? 38.0 : 0.0;
        syncOne(id, &base);
    }
}

// ============================================================================
// Sequencer Step Firing & Real-Time Audio Callback
// ============================================================================
void TeknoEngineHost::triggerDrumGridStep(
    const std::unordered_map<std::string, std::array<int, kMaxSteps>>& grid,
    int stepIdx,
    bool ignoreMute,
    StepEventData* evtOut,
    DrumVoicePool& pool,
    const std::unordered_map<std::string, std::shared_ptr<SampleBufferData>>& samples,
    const std::unordered_map<std::string, DrumTrackParam>& tracks)
{
    if (stepIdx < 0 || stepIdx >= kMaxSteps) return;
    bool anySolo = false;
    if (!ignoreMute) {
        for (const auto& [_, tp] : tracks) {
            if (tp.solo) { anySolo = true; break; }
        }
    }

    for (const auto& [tid, row] : grid) {
        const int v = row[stepIdx];
        if (v <= 0) continue;
        auto sIt = samples.find(tid);
        if (sIt == samples.end() || !sIt->second) continue;
        auto tIt = tracks.find(tid);
        if (tIt == tracks.end()) continue;
        const auto& tp = tIt->second;

        const bool audible = ignoreMute
            ? true
            : (tp.inKit && (anySolo ? (tp.solo && !tp.mute) : !tp.mute));
        if (!audible) continue;

        pool.trigger(sIt->second, tp, v);
        if (evtOut && evtOut->firedCount < 16) {
            std::strncpy(evtOut->firedPads[evtOut->firedCount], tid.c_str(), 39);
            evtOut->firedPads[evtOut->firedCount][39] = '\0';
            evtOut->firedCount++;
        }
    }
}

void TeknoEngineHost::handleStepSimpleSynth(const SynthSeqState& seq, int stepIdx, double durSec, SimpleSynthEngine& synth) {
    if (!seq.hasNotes()) return;
    const int s = stepIdx % std::max(1, seq.length);
    const double gateSec = std::max(0.02, durSec * (seq.gate / 100.0));
    for (int semi = 0; semi < kSynthRows; ++semi) {
        const int v = seq.grid[semi][s];
        if (v > 0)
            synth.noteOn(semi, v == 2 ? 1.15f : 0.85f, -1, gateSec);
    }
}

void TeknoEngineHost::handleStepSurge(int stepIdx, double durSec) {
    if (!surgeInst_ || !surgeApi_.noteOn || !surgeSeq_.hasNotes()) return;
    const int s = stepIdx % std::max(1, surgeSeq_.length);
    const double gateSec = std::max(0.02, durSec * (surgeSeq_.gate / 100.0));
    for (int semi = 0; semi < kSynthRows; ++semi) {
        const int v = surgeSeq_.grid[semi][s];
        if (v > 0) {
            const int key = 12 * (surgeMix_.octave + 1) + semi;
            const int vel = (v == 2) ? 115 : 88;
            surgeApi_.noteOn(surgeInst_, key, vel);
            surgePendingOffs_.push_back({ key, gateSec });
        }
    }
}

void TeknoEngineHost::fireCurrentStep(StepEventData& evtOut) {
    const double durSec = stepDurationSec(bpm_, swing_, currentStep_);

    if (transportMode_ == TransportMode::Pattern) {
        evtOut.mode = 0;
        evtOut.step = currentStep_;
        evtOut.globalStep = globalStep_;
        evtOut.bar = globalStep_ / 16;

        if (activeBank_ >= 0 && activeBank_ < static_cast<int>(bank_.size())) {
            triggerDrumGridStep(bank_[activeBank_].grid, currentStep_, false, &evtOut, drumPool_, samples_, tracks_);
        }
        if (simpleSeq_.enabled)
            handleStepSimpleSynth(simpleSeq_, currentStep_, durSec, simpleSynth_);
        if (surgeSeq_.enabled)
            handleStepSurge(currentStep_, durSec);

        // Advance pattern step
        samplesUntilNextStep_ = durSec * sampleRate_;
        currentStep_ = (currentStep_ + 1) % std::max(1, stepsLen_);
        globalStep_ += 1;
        return;
    }

    if (transportMode_ == TransportMode::Arrangement) {
        const int bar = currentStep_ / 16;
        const int stepInBar = currentStep_ % 16;
        evtOut.mode = 1;
        evtOut.step = stepInBar;
        evtOut.globalStep = currentStep_;
        evtOut.bar = bar;

        std::vector<std::string> loopIds;
        for (const auto& [id, _] : loops_) loopIds.push_back(id);

        // Drums
        if (arr_.isLaneAudible("drums", loopIds) && bar < static_cast<int>(arr_.drums.size())) {
            const auto& ref = arr_.drums[bar];
            if (!ref.isEmpty) {
                if (ref.isClip) {
                    auto cIt = arr_.drumClips.find(ref.clipId);
                    if (cIt != arr_.drumClips.end()) {
                        const int run = consecutiveDrumRun(arr_, bar, ref);
                        const int patStep = (cIt->second.stepsLen == 32) ? ((run % 2) * 16 + stepInBar) : stepInBar;
                        triggerDrumGridStep(cIt->second.grid, patStep, true, &evtOut, drumPool_, samples_, tracks_);
                    }
                } else if (ref.bankIndex >= 0 && ref.bankIndex < static_cast<int>(bank_.size())) {
                    const int run = consecutiveDrumRun(arr_, bar, ref);
                    const int patStep = (stepsLen_ == 32) ? ((run % 2) * 16 + stepInBar) : stepInBar;
                    triggerDrumGridStep(bank_[ref.bankIndex].grid, patStep, false, &evtOut, drumPool_, samples_, tracks_);
                }
            }
        }

        // Live Simple Synth
        const bool simpleHasClip = (bar < static_cast<int>(arr_.liveSimple.size()) && arr_.liveSimple[bar] != 0);
        if (simpleHasClip && arr_.isLaneAudible("live:simple", loopIds) && simpleSeq_.hasNotes()) {
            const int seqStep = consecutiveBinaryRun(arr_.liveSimple, bar) * 16 + stepInBar;
            handleStepSimpleSynth(simpleSeq_, seqStep, durSec, simpleSynth_);
        } else if (stepInBar == 0 && !simpleHasClip) {
            simpleSynth_.allOff();
        }

        // Live Surge XT
        const bool surgeHasClip = (bar < static_cast<int>(arr_.liveSurge.size()) && arr_.liveSurge[bar] != 0);
        if (surgeHasClip && arr_.isLaneAudible("live:surge", loopIds) && surgeSeq_.hasNotes()) {
            const int seqStep = consecutiveBinaryRun(arr_.liveSurge, bar) * 16 + stepInBar;
            handleStepSurge(seqStep, durSec);
        } else if (stepInBar == 0 && !surgeHasClip && surgeInst_ && surgeApi_.allOff) {
            surgeApi_.allOff(surgeInst_);
            surgePendingOffs_.clear();
        }

        // Frozen Loops
        for (const auto& [lid, loop] : loops_) {
            auto lIt = arr_.loops.find(lid);
            const bool hasClip = (lIt != arr_.loops.end() && bar < static_cast<int>(lIt->second.size()) && lIt->second[bar] != 0);
            if (!hasClip) {
                if (stepInBar == 0) loopPool_.stop(lid);
                continue;
            }
            if (loop.steps == 8) {
                if (stepInBar == 0 || stepInBar == 8)
                    loopPool_.trigger(lid, loop.audio, loop.bpm, bpm_, false);
            } else if (loop.steps == 16) {
                if (stepInBar == 0)
                    loopPool_.trigger(lid, loop.audio, loop.bpm, bpm_, false);
            } else if (loop.steps == 32) {
                if (stepInBar == 0 && consecutiveBinaryRun(lIt->second, bar) % 2 == 0)
                    loopPool_.trigger(lid, loop.audio, loop.bpm, bpm_, false);
            }
        }

        samplesUntilNextStep_ = durSec * sampleRate_;
        currentStep_ += 1;
        globalStep_ = currentStep_;

        if (currentStep_ >= arrEndStep_) {
            if (arrRecording_) {
                arrRecInTail_ = true;
                arrRecTailRemainingSec_ = 1.5;
                transportMode_ = TransportMode::Stopped;
            } else if (arr_.loopSong && arrEndStep_ > 0) {
                currentStep_ = 0;
            } else {
                transportMode_ = TransportMode::Stopped;
                simpleSynth_.allOff();
                if (surgeInst_ && surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
                loopPool_.stopAll();
                pendingStopMode_ = 1;
                pendingStopEvent_.store(true, std::memory_order_release);
            }
        }
    }
}

void TeknoEngineHost::finalizeLiveRecordingLocked() {
    if (!arrRecording_) return;
    arrRecording_ = false;
    arrRecInTail_ = false;
    arrRecTailRemainingSec_ = 0.0;
    const int frames = static_cast<int>(arrRecL_.size());
    if (frames > 0) {
        auto wav = encodeStereoWav16(arrRecL_.data(), arrRecR_.data(), frames, sampleRate_);
        const std::string id = blobs_.put(std::move(wav));
        pendingStopBlobUrl_ = "tekno-audio://blob/" + id;
        pendingStopDuration_ = static_cast<double>(frames) / sampleRate_;
    }
    arrRecL_.clear();
    arrRecR_.clear();
    pendingStopMode_ = 1;
    pendingStopEvent_.store(true, std::memory_order_release);
}

void TeknoEngineHost::processAudioBlock(float* outL, float* outR, int numFrames) noexcept {
    if (!outL || !outR || numFrames <= 0) return;

    std::unique_lock<std::mutex> lock(stateMutex_, std::try_to_lock);
    if (!lock.owns_lock()) {
        std::fill_n(outL, numFrames, 0.0f);
        std::fill_n(outR, numFrames, 0.0f);
        return;
    }

    const bool useLaneStrips = (transportMode_ == TransportMode::Arrangement || arrRecInTail_);
    const double dt = 1.0 / sampleRate_;

    // Update pending Surge note offs & render Surge block once
    const int surgeFrames = std::min(numFrames, static_cast<int>(surgeScratchL_.size()));
    std::fill_n(surgeScratchL_.data(), surgeFrames, 0.0f);
    std::fill_n(surgeScratchR_.data(), surgeFrames, 0.0f);
    if (surgeInst_ && surgeApi_.render) {
        for (auto it = surgePendingOffs_.begin(); it != surgePendingOffs_.end();) {
            it->remainingSec -= static_cast<double>(numFrames) * dt;
            if (it->remainingSec <= 0.0) {
                if (surgeApi_.noteOff) surgeApi_.noteOff(surgeInst_, it->key);
                it = surgePendingOffs_.erase(it);
            } else {
                ++it;
            }
        }
        surgeApi_.render(surgeInst_, surgeScratchL_.data(), surgeScratchR_.data(), surgeFrames);
    }

    const float surgeVol = static_cast<float>(surgeMix_.vol / 100.0);
    const float surgeDly = static_cast<float>(surgeMix_.dly / 100.0);
    const float surgeRev = static_cast<float>(surgeMix_.rev / 100.0);

    for (int i = 0; i < numFrames; ++i) {
        // Step clock
        if (transportMode_ != TransportMode::Stopped) {
            if (samplesUntilNextStep_ <= 0.0) {
                StepEventData evt;
                fireCurrentStep(evt);
                stepQueue_.push(evt);
            }
            samplesUntilNextStep_ -= 1.0;
        }

        // Recording tail countdown
        if (arrRecInTail_) {
            arrRecTailRemainingSec_ -= dt;
            if (arrRecTailRemainingSec_ <= 0.0)
                finalizeLiveRecordingLocked();
        }

        // 1. Drums + Kick Punch Bus
        float kickL = 0.0f, kickR = 0.0f, otherL = 0.0f, otherR = 0.0f;
        float drumDlyL = 0.0f, drumDlyR = 0.0f, drumRevL = 0.0f, drumRevR = 0.0f;
        drumPool_.renderSample(kickL, kickR, otherL, otherR, drumDlyL, drumDlyR, drumRevL, drumRevR);
        auto kp = kickPunchBus_.process(kickL, kickR);
        const float drumDryL = kp.l + otherL;
        const float drumDryR = kp.r + otherR;

        // 2. Simple Synth
        float simpL = 0.0f, simpR = 0.0f, simpDlyL = 0.0f, simpDlyR = 0.0f, simpRevL = 0.0f, simpRevR = 0.0f;
        simpleSynth_.renderSample(simpL, simpR, simpDlyL, simpDlyR, simpRevL, simpRevR);

        // 3. Surge XT
        const int si = std::min(i, surgeFrames - 1);
        const float srgL = surgeScratchL_[si] * surgeVol;
        const float srgR = surgeScratchR_[si] * surgeVol;
        const float srgDlyL = srgL * surgeDly;
        const float srgDlyR = srgR * surgeDly;
        const float srgRevL = srgL * surgeRev;
        const float srgRevR = srgR * surgeRev;

        // 4. Vocal Lab Preview
        float vocL = 0.0f, vocR = 0.0f, vocDlyL = 0.0f, vocDlyR = 0.0f, vocRevL = 0.0f, vocRevR = 0.0f;
        vocalEngine_.renderSample(vocL, vocR, vocDlyL, vocDlyR, vocRevL, vocRevR);

        float masterDryL = vocL, masterDryR = vocR;
        float masterDlyL = vocDlyL, masterDlyR = vocDlyR;
        float masterRevL = vocRevL, masterRevR = vocRevR;

        if (useLaneStrips) {
            laneBuses_["drums"].processAndRoute(drumDryL, drumDryR, drumDlyL, drumDlyR, drumRevL, drumRevR,
                                                masterDryL, masterDryR, masterDlyL, masterDlyR, masterRevL, masterRevR);
            laneBuses_["live:simple"].processAndRoute(simpL, simpR, simpDlyL, simpDlyR, simpRevL, simpRevR,
                                                      masterDryL, masterDryR, masterDlyL, masterDlyR, masterRevL, masterRevR);
            laneBuses_["live:surge"].processAndRoute(srgL, srgR, srgDlyL, srgDlyR, srgRevL, srgRevR,
                                                     masterDryL, masterDryR, masterDlyL, masterDlyR, masterRevL, masterRevR);
        } else {
            masterDryL += drumDryL + simpL + srgL;
            masterDryR += drumDryR + simpR + srgR;
            masterDlyL += drumDlyL + simpDlyL + srgDlyL;
            masterDlyR += drumDlyR + simpDlyR + srgDlyR;
            masterRevL += drumRevL + simpRevL + srgRevL;
            masterRevR += drumRevR + simpRevR + srgRevR;
        }

        // 5. Frozen Synth Loops
        for (const auto& [lid, loop] : loops_) {
            float lL = 0.0f, lR = 0.0f;
            loopPool_.advanceAndRender(lid, bpm_, lL, lR);
            if (lL == 0.0f && lR == 0.0f) continue;
            if (useLaneStrips) {
                laneBuses_[lid].processAndRoute(lL, lR, 0.0f, 0.0f, 0.0f, 0.0f,
                                                masterDryL, masterDryR, masterDlyL, masterDlyR, masterRevL, masterRevR);
            } else if (!loop.mute) {
                const float gL = lL * loop.vol;
                const float gR = lR * loop.vol;
                masterDryL += gL;
                masterDryR += gR;
                if (loop.delayOn) { masterDlyL += gL * 0.45f; masterDlyR += gR * 0.45f; }
                if (loop.revOn) { masterRevL += gL * 0.38f; masterRevR += gR * 0.38f; }
            }
        }

        // 6. Master FX Bus
        auto m = masterFxBus_.process(masterDryL, masterDryR, masterDlyL, masterDlyR, masterRevL, masterRevR);
        outL[i] = m.l;
        outR[i] = m.r;

        if (arrRecording_) {
            arrRecL_.push_back(m.l);
            arrRecR_.push_back(m.r);
        }
    }

    // Optional live microphone monitor mix-in
    if (recArmed_ && recMonitor_) {
        std::lock_guard<std::mutex> rlock(recMutex_);
        const int avail = std::min(numFrames, static_cast<int>(recLiveInL_.size()));
        for (int i = 0; i < avail; ++i) {
            outL[i] = std::max(-1.0f, std::min(1.0f, outL[i] + recLiveInL_[i] * 0.85f));
            outR[i] = std::max(-1.0f, std::min(1.0f, outR[i] + recLiveInR_[i] * 0.85f));
        }
    }
}

// ============================================================================
// CoreAudio Live Input Recorder Callback
// ============================================================================
void TeknoEngineHost::audioDeviceAboutToStart(juce::AudioIODevice* device) {
    if (device) recSampleRate_ = device->getCurrentSampleRate();
}

void TeknoEngineHost::audioDeviceStopped() {}

void TeknoEngineHost::audioDeviceIOCallbackWithContext(
    const float* const* inputChannelData, int numInputChannels,
    float* const* outputChannelData, int numOutputChannels,
    int numSamples, const juce::AudioIODeviceCallbackContext&)
{
    if (numSamples <= 0 || numInputChannels <= 0 || !inputChannelData[0])
        return;

    const float* inL = inputChannelData[0];
    const float* inR = (numInputChannels > 1 && inputChannelData[1]) ? inputChannelData[1] : inL;

    float peak = 0.0f;
    for (int i = 0; i < numSamples; ++i) {
        peak = std::max(peak, std::max(std::abs(inL[i]), std::abs(inR[i])));
    }
    float prevPeak = recPeak_.load(std::memory_order_relaxed);
    if (peak > prevPeak) recPeak_.store(peak, std::memory_order_relaxed);
    if (peak >= 0.98f) recClip_.store(true, std::memory_order_relaxed);

    std::lock_guard<std::mutex> lock(recMutex_);
    recLiveInL_.assign(inL, inL + numSamples);
    recLiveInR_.assign(inR, inR + numSamples);

    if (recCapturing_) {
        recRawL_.insert(recRawL_.end(), inL, inL + numSamples);
        recRawR_.insert(recRawR_.end(), inR, inR + numSamples);
        recElapsedSec_.store(static_cast<double>(recRawL_.size()) / std::max(8000.0, recSampleRate_), std::memory_order_relaxed);
    }

    // Do not overwrite Tracktion output channels unless no Tracktion audio is active
    (void)outputChannelData;
    (void)numOutputChannels;
}

// ============================================================================
// CoreMIDI Input Handling
// ============================================================================
void TeknoEngineHost::refreshMidiDevices(bool emitEvent) {
    auto devices = juce::MidiInput::getAvailableDevices();
    std::vector<std::string> names;
    std::vector<std::unique_ptr<juce::MidiInput>> opened;

    for (const auto& info : devices) {
        names.push_back(info.name.toStdString());
        if (auto mi = juce::MidiInput::openDevice(info.identifier, this)) {
            mi->start();
            opened.push_back(std::move(mi));
        }
    }

    {
        std::lock_guard<std::mutex> lock(midiMutex_);
        for (auto& old : midiInputs_)
            if (old) old->stop();
        midiInputs_ = std::move(opened);
        midiDeviceNames_ = names;
    }

    if (emitEvent) {
        auto* obj = new juce::DynamicObject();
        obj->setProperty("type", "midiDevices");
        juce::Array<juce::var> arr;
        for (const auto& n : names) arr.add(juce::String(n));
        obj->setProperty("inputs", arr);
        pushEvent(juce::var(obj));
    }
}

void TeknoEngineHost::handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& message) {
    const uint8_t* raw = message.getRawData();
    const int size = message.getRawDataSize();
    if (size < 1) return;

    auto* obj = new juce::DynamicObject();
    obj->setProperty("type", "midiMessage");
    obj->setProperty("status", static_cast<int>(raw[0]));
    obj->setProperty("data1", size > 1 ? static_cast<int>(raw[1]) : 0);
    obj->setProperty("data2", size > 2 ? static_cast<int>(raw[2]) : 0);
    pushEvent(juce::var(obj));
}

// ============================================================================
// Surge Helpers
// ============================================================================
juce::var TeknoEngineHost::buildSurgeParamsObject(TeknoSurgeInstance* inst) const {
    auto* obj = new juce::DynamicObject();
    if (!inst || !surgeApi_.paramIndex || !surgeApi_.getParam01)
        return juce::var(obj);

    for (const char* name : kSurgeKnobNames) {
        const int idx = surgeApi_.paramIndex(inst, name);
        const double val = (idx >= 0) ? static_cast<double>(surgeApi_.getParam01(inst, idx)) : 0.0;
        obj->setProperty(name, val);
    }
    return juce::var(obj);
}

// ============================================================================
// Command Dispatcher
// ============================================================================
juce::var TeknoEngineHost::handleCommand(const juce::String& cmd, const juce::var& p) {
    if (cmd == "engine.init") return cmdEngineInit(p);
    if (cmd == "samples.register") return cmdSamplesRegister(p);
    if (cmd == "samples.remove") return cmdSamplesRemove(p);
    if (cmd == "samples.audition") return cmdSamplesAudition(p);
    if (cmd == "transport.play") return cmdTransportPlay(p);
    if (cmd == "transport.stop") return cmdTransportStop();
    if (cmd == "transport.setBpm") return cmdTransportSetBpm(p);
    if (cmd == "transport.setSwing") return cmdTransportSetSwing(p);
    if (cmd == "transport.setStepsLen") return cmdTransportSetStepsLen(p);
    if (cmd == "drums.setGrid") return cmdDrumsSetGrid(p);
    if (cmd == "drums.setActiveBank") return cmdDrumsSetActiveBank(p);
    if (cmd == "drums.setTrackParams") return cmdDrumsSetTrackParams(p);
    if (cmd == "fx.setMaster") return cmdFxSetMaster(p);
    if (cmd == "simpleSynth.setParams") return cmdSimpleSynthSetParams(p);
    if (cmd == "simpleSynth.noteOn") return cmdSimpleSynthNoteOn(p);
    if (cmd == "simpleSynth.noteOff") return cmdSimpleSynthNoteOff(p);
    if (cmd == "simpleSynth.audition") return cmdSimpleSynthAudition(p);
    if (cmd == "simpleSynth.allOff") return cmdSimpleSynthAllOff();
    if (cmd == "synthSeq.setState") return cmdSynthSeqSetState(p);
    if (cmd == "synthSeq.renderLoop") return cmdSynthSeqRenderLoop(p);
    if (cmd == "surge.init") return cmdSurgeInit();
    if (cmd == "surge.loadPatch") return cmdSurgeLoadPatch(p);
    if (cmd == "surge.setParam") return cmdSurgeSetParam(p);
    if (cmd == "surge.setMix") return cmdSurgeSetMix(p);
    if (cmd == "surge.noteOn") return cmdSurgeNoteOn(p);
    if (cmd == "surge.noteOff") return cmdSurgeNoteOff(p);
    if (cmd == "surge.allOff") return cmdSurgeAllOff();
    if (cmd == "loops.upsert") return cmdLoopsUpsert(p);
    if (cmd == "loops.updateMix") return cmdLoopsUpdateMix(p);
    if (cmd == "loops.remove") return cmdLoopsRemove(p);
    if (cmd == "loops.clear") return cmdLoopsClear();
    if (cmd == "loops.preview") return cmdLoopsPreview(p);
    if (cmd == "arrangement.sync") return cmdArrangementSync(p);
    if (cmd == "arrangement.setLaneFx") return cmdArrangementSetLaneFx(p);
    if (cmd == "arrangement.play") return cmdArrangementPlay(p);
    if (cmd == "arrangement.stop") return cmdArrangementStop();
    if (cmd == "arrangement.rewind") return cmdArrangementRewind();
    if (cmd == "export.patternWav") return cmdExportPatternWav(p);
    if (cmd == "export.arrangementWav") return cmdExportArrangementWav(p);
    if (cmd == "vocal.loadBuffer") return cmdVocalLoadBuffer(p);
    if (cmd == "vocal.playPreview") return cmdVocalPlayPreview(p);
    if (cmd == "vocal.updateLiveFx") return cmdVocalUpdateLiveFx(p);
    if (cmd == "vocal.stopPreview") return cmdVocalStopPreview();
    if (cmd == "vocal.renderOffline") return cmdVocalRenderOffline(p);
    if (cmd == "recorder.listDevices") return cmdRecorderListDevices();
    if (cmd == "recorder.arm") return cmdRecorderArm(p);
    if (cmd == "recorder.setMonitor") return cmdRecorderSetMonitor(p);
    if (cmd == "recorder.disarm") return cmdRecorderDisarm();
    if (cmd == "recorder.start") return cmdRecorderStart();
    if (cmd == "recorder.stop") return cmdRecorderStop();
    if (cmd == "recorder.process") return cmdRecorderProcess(p);

    return makeErr("Unknown command: " + cmd);
}

juce::var TeknoEngineHost::cmdEngineInit(const juce::var& p) {
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        loadFactorySamplesIfNeeded();

        bpm_ = std::max(40.0, std::min(300.0, getNumProp(p, "bpm", bpm_)));
        swing_ = std::max(0.0, std::min(100.0, getNumProp(p, "swing", swing_)));
        const int sl = static_cast<int>(getNumProp(p, "stepsLen", stepsLen_));
        stepsLen_ = (sl == 16 || sl == 32) ? sl : 32;
        activeBank_ = static_cast<int>(getNumProp(p, "activeBank", activeBank_));
        syncTempoToTracktion(bpm_);

        if (auto* obj = p.getDynamicObject()) {
            if (obj->hasProperty("fx")) {
                const auto& fxVar = obj->getProperty("fx");
                masterFx_.filter = getNumProp(fxVar, "filter", masterFx_.filter);
                masterFx_.res = getNumProp(fxVar, "res", masterFx_.res);
                masterFx_.drive = getNumProp(fxVar, "drive", masterFx_.drive);
                masterFx_.delay = getNumProp(fxVar, "delay", masterFx_.delay);
                masterFx_.reverb = getNumProp(fxVar, "reverb", masterFx_.reverb);
                masterFx_.master = getNumProp(fxVar, "master", masterFx_.master);
                masterFxBus_.updateParams(masterFx_, bpm_);
            }
            if (obj->hasProperty("tracks")) {
                if (auto* to = obj->getProperty("tracks").getDynamicObject()) {
                    const auto& props = to->getProperties();
                    for (int i = 0; i < props.size(); ++i) {
                        const std::string tid = props.getName(i).toString().toStdString();
                        const auto& tv = props.getValueAt(i);
                        auto& tp = tracks_[tid];
                        tp.id = tid;
                        tp.vol = static_cast<float>(getNumProp(tv, "vol", tp.vol));
                        tp.pitch = static_cast<float>(getNumProp(tv, "pitch", tp.pitch));
                        tp.decay = static_cast<float>(getNumProp(tv, "decay", tp.decay));
                        tp.mute = getBoolProp(tv, "mute", tp.mute);
                        tp.solo = getBoolProp(tv, "solo", tp.solo);
                        tp.delayOn = getBoolProp(tv, "delayOn", tp.delayOn);
                        tp.revOn = getBoolProp(tv, "revOn", tp.revOn);
                        tp.group = getStrProp(tv, "group", tp.group);
                        tp.inKit = getBoolProp(tv, "inKit", tp.inKit);
                    }
                }
            }
            if (obj->hasProperty("bank")) {
                const auto& bankVar = obj->getProperty("bank");
                if (bankVar.isArray() && bankVar.size() > 0) {
                    bank_.clear();
                    for (int i = 0; i < bankVar.size(); ++i) {
                        const auto& patVar = bankVar[i];
                        DrumPattern pat;
                        pat.name = getStrProp(patVar, "name", "P" + std::to_string(i + 1));
                        if (auto* po = patVar.getDynamicObject()) {
                            if (po->hasProperty("grid"))
                                parseDrumGridObject(po->getProperty("grid"), pat.grid);
                        }
                        bank_.push_back(std::move(pat));
                    }
                }
            }
            if (obj->hasProperty("simpleSynth")) {
                simpleSynth_.setParams(parseSimpleSynthParams(obj->getProperty("simpleSynth"), simpleSynth_.getParams()));
            }
            if (obj->hasProperty("synthSeq")) {
                const auto& sq = obj->getProperty("synthSeq");
                if (auto* so = sq.getDynamicObject()) {
                    if (so->hasProperty("simple"))
                        simpleSeq_ = parseSynthSeq(so->getProperty("simple"), simpleSeq_);
                    if (so->hasProperty("surge"))
                        surgeSeq_ = parseSynthSeq(so->getProperty("surge"), surgeSeq_);
                }
            }
        }
    }

    if (!headless_) refreshMidiDevices(true);

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("sampleRate", static_cast<int>(std::llround(sampleRate_)));
    res->setProperty("sampleCount", static_cast<int>(samples_.size()));
    res->setProperty("surgePatchCount", surgePatchCount_);
    juce::Array<juce::var> patchArr;
    for (const auto& pn : surgePatches_) patchArr.add(juce::String(pn));
    res->setProperty("surgePatches", patchArr);

    juce::Array<juce::var> midiArr;
    {
        std::lock_guard<std::mutex> lock(midiMutex_);
        for (const auto& mn : midiDeviceNames_) midiArr.add(juce::String(mn));
    }
    res->setProperty("midiInputs", midiArr);
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdSamplesRegister(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    const std::string b64 = getStrProp(p, "b64Wav", getStrProp(p, "b64", ""));
    if (id.empty() || b64.empty()) return makeErr("samples.register requires id and b64Wav");

    auto bytes = decodeBase64(b64);
    auto sample = decodeWavToSample(bytes, sampleRate_, id, getStrProp(p, "label", id));
    if (!sample) return makeErr("Failed to decode WAV sample for " + juce::String(id));

    std::lock_guard<std::mutex> lock(stateMutex_);
    sample->group = getStrProp(p, "group", "perc");
    sample->choke = static_cast<int>(getNumProp(p, "choke", 0));
    sample->defaultVol = static_cast<float>(getNumProp(p, "vol", 0.9));
    sample->defaultPitch = static_cast<float>(getNumProp(p, "pitch", 0.0));
    sample->defaultDelay = static_cast<float>(getNumProp(p, "delay", 0.0));
    sample->defaultRev = static_cast<float>(getNumProp(p, "rev", 0.0));
    samples_[id] = sample;

    auto it = tracks_.find(id);
    if (it == tracks_.end()) {
        DrumTrackParam tp;
        tp.id = id;
        tp.group = sample->group;
        tp.choke = sample->choke;
        tp.defaultDelay = sample->defaultDelay;
        tp.defaultRev = sample->defaultRev;
        tp.vol = sample->defaultVol;
        tp.pitch = sample->defaultPitch;
        tp.delayOn = sample->defaultDelay > 0.14f;
        tp.revOn = sample->defaultRev > 0.18f;
        tp.inKit = true;
        tracks_[id] = tp;
    } else {
        it->second.id = id;
        it->second.choke = sample->choke;
        it->second.defaultDelay = sample->defaultDelay;
        it->second.defaultRev = sample->defaultRev;
    }
    return makeOk();
}

juce::var TeknoEngineHost::cmdSamplesRemove(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    std::lock_guard<std::mutex> lock(stateMutex_);
    samples_.erase(id);
    tracks_.erase(id);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSamplesAudition(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    const int vel = static_cast<int>(getNumProp(p, "velLevel", 2));
    std::lock_guard<std::mutex> lock(stateMutex_);
    auto sIt = samples_.find(id);
    if (sIt == samples_.end()) return makeErr("Sample not found: " + juce::String(id));
    auto tIt = tracks_.find(id);
    if (tIt == tracks_.end()) return makeErr("Track params not found: " + juce::String(id));
    drumPool_.trigger(sIt->second, tIt->second, vel);
    return makeOk();
}

juce::var TeknoEngineHost::cmdTransportPlay(const juce::var&) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    transportMode_ = TransportMode::Pattern;
    currentStep_ = 0;
    globalStep_ = 0;
    samplesUntilNextStep_ = 0.0;
    arrRecInTail_ = false;
    return makeOk();
}

juce::var TeknoEngineHost::cmdTransportStop() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    transportMode_ = TransportMode::Stopped;
    simpleSynth_.allOff();
    if (surgeInst_ && surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
    surgePendingOffs_.clear();
    loopPool_.stopAll();
    if (arrRecording_) finalizeLiveRecordingLocked();
    return makeOk();
}

juce::var TeknoEngineHost::cmdTransportSetBpm(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    bpm_ = std::max(40.0, std::min(300.0, getNumProp(p, "bpm", bpm_)));
    masterFxBus_.updateParams(masterFx_, bpm_);
    syncTempoToTracktion(bpm_);
    if (surgeInst_ && surgeApi_.setTempo) surgeApi_.setTempo(surgeInst_, bpm_);
    return makeOk();
}

juce::var TeknoEngineHost::cmdTransportSetSwing(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    swing_ = std::max(0.0, std::min(100.0, getNumProp(p, "swing", swing_)));
    return makeOk();
}

juce::var TeknoEngineHost::cmdTransportSetStepsLen(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int sl = static_cast<int>(getNumProp(p, "stepsLen", stepsLen_));
    stepsLen_ = (sl == 16 || sl == 32) ? sl : 32;
    return makeOk();
}

juce::var TeknoEngineHost::cmdDrumsSetGrid(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int idx = static_cast<int>(getNumProp(p, "bankIndex", activeBank_));
    if (auto* obj = p.getDynamicObject()) {
        if (obj->hasProperty("activeBank"))
            activeBank_ = static_cast<int>(getNumProp(p, "activeBank", activeBank_));
        if (idx >= 0) {
            if (idx >= static_cast<int>(bank_.size()))
                bank_.resize(idx + 1);
            if (obj->hasProperty("grid"))
                parseDrumGridObject(obj->getProperty("grid"), bank_[idx].grid);
        }
    }
    return makeOk();
}

juce::var TeknoEngineHost::cmdDrumsSetActiveBank(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    activeBank_ = std::max(0, static_cast<int>(getNumProp(p, "activeBank", activeBank_)));
    return makeOk();
}

juce::var TeknoEngineHost::cmdDrumsSetTrackParams(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    auto applyOne = [&](const std::string& tid, const juce::var& tv) {
        auto& tp = tracks_[tid];
        tp.id = tid;
        tp.vol = static_cast<float>(getNumProp(tv, "vol", tp.vol));
        tp.pitch = static_cast<float>(getNumProp(tv, "pitch", tp.pitch));
        tp.decay = static_cast<float>(getNumProp(tv, "decay", tp.decay));
        tp.mute = getBoolProp(tv, "mute", tp.mute);
        tp.solo = getBoolProp(tv, "solo", tp.solo);
        tp.delayOn = getBoolProp(tv, "delayOn", tp.delayOn);
        tp.revOn = getBoolProp(tv, "revOn", tp.revOn);
        tp.group = getStrProp(tv, "group", tp.group);
        tp.inKit = getBoolProp(tv, "inKit", tp.inKit);
    };

    if (auto* obj = p.getDynamicObject()) {
        if (obj->hasProperty("tracks")) {
            if (auto* to = obj->getProperty("tracks").getDynamicObject()) {
                const auto& props = to->getProperties();
                for (int i = 0; i < props.size(); ++i)
                    applyOne(props.getName(i).toString().toStdString(), props.getValueAt(i));
            }
        } else {
            const std::string tid = getStrProp(p, "id", "");
            if (!tid.empty()) applyOne(tid, p);
        }
    }
    return makeOk();
}

juce::var TeknoEngineHost::cmdFxSetMaster(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    masterFx_.filter = getNumProp(p, "filter", masterFx_.filter);
    masterFx_.res = getNumProp(p, "res", masterFx_.res);
    masterFx_.drive = getNumProp(p, "drive", masterFx_.drive);
    masterFx_.delay = getNumProp(p, "delay", masterFx_.delay);
    masterFx_.reverb = getNumProp(p, "reverb", masterFx_.reverb);
    masterFx_.master = getNumProp(p, "master", masterFx_.master);
    masterFxBus_.updateParams(masterFx_, bpm_);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSimpleSynthSetParams(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const juce::var src = (p.getDynamicObject() && p.getDynamicObject()->hasProperty("params"))
        ? p.getDynamicObject()->getProperty("params")
        : p;
    simpleSynth_.setParams(parseSimpleSynthParams(src, simpleSynth_.getParams()));
    return makeOk();
}

juce::var TeknoEngineHost::cmdSimpleSynthNoteOn(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int semi = static_cast<int>(getNumProp(p, "semi", 0));
    const float vel = static_cast<float>(getNumProp(p, "vel", 1.0));
    int midiNote = -1;
    if (auto* obj = p.getDynamicObject(); obj && obj->hasProperty("midiNote"))
        midiNote = static_cast<int>(getNumProp(p, "midiNote", -1));
    const int vid = simpleSynth_.noteOn(semi, vel, midiNote);
    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("voiceId", vid);
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdSimpleSynthNoteOff(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int semi = static_cast<int>(getNumProp(p, "semi", 0));
    int midiNote = -1;
    if (auto* obj = p.getDynamicObject(); obj && obj->hasProperty("midiNote"))
        midiNote = static_cast<int>(getNumProp(p, "midiNote", -1));
    simpleSynth_.noteOff(semi, midiNote);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSimpleSynthAudition(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int semi = static_cast<int>(getNumProp(p, "semi", 0));
    simpleSynth_.noteOn(semi, 0.85f, -1, 0.18);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSimpleSynthAllOff() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    simpleSynth_.allOff();
    return makeOk();
}

juce::var TeknoEngineHost::cmdSynthSeqSetState(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const std::string id = getStrProp(p, "id", "simple");
    if (id == "surge")
        surgeSeq_ = parseSynthSeq(p, surgeSeq_);
    else
        simpleSeq_ = parseSynthSeq(p, simpleSeq_);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSurgeInit() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!surgeApi_.loadIfNeeded()) {
        return makeErr("libtekno_surge.dylib not found");
    }
    if (!surgeInst_) {
        const char* dataPtr = surgeApi_.dataDir.empty() ? nullptr : surgeApi_.dataDir.c_str();
        surgeInst_ = surgeApi_.create(static_cast<int>(std::llround(sampleRate_)), dataPtr);
        if (!surgeInst_) return makeErr("tekno_surge_create returned null");
        if (surgeApi_.setTempo) surgeApi_.setTempo(surgeInst_, bpm_);
        surgePatchCount_ = surgeApi_.patchCount ? surgeApi_.patchCount(surgeInst_) : 0;
        surgePatches_.clear();
        for (int i = 0; i < surgePatchCount_; ++i) {
            const char* name = surgeApi_.patchName ? surgeApi_.patchName(surgeInst_, i) : "";
            surgePatches_.emplace_back(name ? name : "");
        }
    }

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("patchCount", surgePatchCount_);
    juce::Array<juce::var> patches;
    for (const auto& pn : surgePatches_) patches.add(juce::String(pn));
    res->setProperty("patches", patches);
    res->setProperty("params", buildSurgeParamsObject(surgeInst_));
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdSurgeLoadPatch(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!surgeInst_) return makeErr("Surge XT not initialized");
    const int idx = static_cast<int>(getNumProp(p, "index", 0));
    if (surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
    surgePendingOffs_.clear();
    if (surgeApi_.loadPatch) surgeApi_.loadPatch(surgeInst_, idx);
    surgePatchIndex_ = idx;
    surgeParamOverrides_.clear();

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("params", buildSurgeParamsObject(surgeInst_));
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdSurgeSetParam(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!surgeInst_) return makeErr("Surge XT not initialized");
    const std::string name = getStrProp(p, "name", "");
    int idx = static_cast<int>(getNumProp(p, "index", -1));
    const float val = static_cast<float>(std::max(0.0, std::min(1.0, getNumProp(p, "value01", 0.0))));
    if (!name.empty() && surgeApi_.paramIndex) {
        const int byName = surgeApi_.paramIndex(surgeInst_, name.c_str());
        if (byName >= 0) idx = byName;
    }
    if (idx >= 0 && surgeApi_.setParam01) {
        surgeApi_.setParam01(surgeInst_, idx, val);
        if (!name.empty()) surgeParamOverrides_[name] = val;
    } else if (!name.empty()) {
        return makeErr("Unknown Surge parameter: " + juce::String(name));
    }
    return makeOk();
}

juce::var TeknoEngineHost::cmdSurgeSetMix(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    surgeMix_.vol = getNumProp(p, "vol", surgeMix_.vol);
    surgeMix_.dly = getNumProp(p, "dly", surgeMix_.dly);
    surgeMix_.rev = getNumProp(p, "rev", surgeMix_.rev);
    surgeMix_.octave = static_cast<int>(getNumProp(p, "octave", surgeMix_.octave));
    return makeOk();
}

juce::var TeknoEngineHost::cmdSurgeNoteOn(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!surgeInst_) return makeErr("Surge XT not initialized");
    const int key = static_cast<int>(getNumProp(p, "key", 60));
    const int vel = static_cast<int>(getNumProp(p, "vel", 100));
    surgeApi_.noteOn(surgeInst_, key, vel);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSurgeNoteOff(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!surgeInst_) return makeErr("Surge XT not initialized");
    const int key = static_cast<int>(getNumProp(p, "key", 60));
    surgeApi_.noteOff(surgeInst_, key);
    return makeOk();
}

juce::var TeknoEngineHost::cmdSurgeAllOff() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (surgeInst_ && surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
    surgePendingOffs_.clear();
    return makeOk();
}

juce::var TeknoEngineHost::cmdLoopsUpsert(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    const std::string b64 = getStrProp(p, "b64Wav", getStrProp(p, "b64", ""));
    if (id.empty()) return makeErr("loops.upsert requires id");

    std::shared_ptr<SampleBufferData> audio;
    if (!b64.empty()) {
        auto bytes = decodeBase64(b64);
        audio = decodeWavToSample(bytes, sampleRate_, id, getStrProp(p, "name", id));
    }

    std::lock_guard<std::mutex> lock(stateMutex_);
    auto& loop = loops_[id];
    loop.id = id;
    loop.name = getStrProp(p, "name", loop.name.empty() ? id : loop.name);
    loop.source = getStrProp(p, "source", loop.source);
    loop.steps = static_cast<int>(getNumProp(p, "steps", loop.steps));
    loop.bpm = getNumProp(p, "bpm", bpm_);
    loop.vol = static_cast<float>(getNumProp(p, "vol", loop.vol));
    loop.mute = getBoolProp(p, "mute", loop.mute);
    loop.delayOn = getBoolProp(p, "delayOn", loop.delayOn);
    loop.revOn = getBoolProp(p, "revOn", loop.revOn);
    if (audio) loop.audio = audio;

    ensureLaneStripLocked(id);
    updateAllLaneStripsLocked();
    return makeOk();
}

juce::var TeknoEngineHost::cmdLoopsUpdateMix(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    std::lock_guard<std::mutex> lock(stateMutex_);
    auto it = loops_.find(id);
    if (it == loops_.end()) return makeOk();
    it->second.vol = static_cast<float>(getNumProp(p, "vol", it->second.vol));
    it->second.mute = getBoolProp(p, "mute", it->second.mute);
    it->second.delayOn = getBoolProp(p, "delayOn", it->second.delayOn);
    it->second.revOn = getBoolProp(p, "revOn", it->second.revOn);
    updateAllLaneStripsLocked();
    return makeOk();
}

juce::var TeknoEngineHost::cmdLoopsRemove(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    std::lock_guard<std::mutex> lock(stateMutex_);
    loopPool_.stop(id);
    loops_.erase(id);
    laneBuses_.erase(id);
    return makeOk();
}

juce::var TeknoEngineHost::cmdLoopsClear() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    loopPool_.stopAll();
    loops_.clear();
    for (auto it = laneBuses_.begin(); it != laneBuses_.end();) {
        if (it->first != "drums" && it->first != "live:simple" && it->first != "live:surge")
            it = laneBuses_.erase(it);
        else
            ++it;
    }
    return makeOk();
}

juce::var TeknoEngineHost::cmdLoopsPreview(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "");
    const bool play = getBoolProp(p, "play", false);
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!play) {
        loopPool_.stop(id);
        return makeOk();
    }
    auto it = loops_.find(id);
    if (it == loops_.end() || !it->second.audio) return makeErr("Loop audio not found");
    loopPool_.trigger(id, it->second.audio, it->second.bpm, bpm_, true);
    return makeOk();
}

juce::var TeknoEngineHost::cmdArrangementSync(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    arr_.bars = std::max(1, static_cast<int>(getNumProp(p, "bars", arr_.bars)));
    arr_.loopSong = getBoolProp(p, "loopSong", arr_.loopSong);

    if (auto* obj = p.getDynamicObject()) {
        if (obj->hasProperty("drums") && obj->getProperty("drums").isArray()) {
            const auto& dv = obj->getProperty("drums");
            arr_.drums.assign(arr_.bars, ArrangementDrumRef {});
            const int n = std::min(arr_.bars, dv.size());
            for (int b = 0; b < n; ++b) {
                const auto& item = dv[b];
                if (item.isString()) {
                    arr_.drums[b] = { false, true, 0, item.toString().toStdString() };
                } else if (item.isInt() || item.isInt64() || item.isDouble()) {
                    arr_.drums[b] = { false, false, static_cast<int>(item), "" };
                }
            }
        }
        if (obj->hasProperty("drumClips") && obj->getProperty("drumClips").isArray()) {
            arr_.drumClips.clear();
            const auto& clips = obj->getProperty("drumClips");
            for (int i = 0; i < clips.size(); ++i) {
                const auto& cv = clips[i];
                if (!cv.getDynamicObject()) continue;
                DrumClipData clip;
                clip.id = getStrProp(cv, "id", "");
                clip.name = getStrProp(cv, "name", "");
                clip.stepsLen = static_cast<int>(getNumProp(cv, "stepsLen", 32)) == 16 ? 16 : 32;
                if (auto* co = cv.getDynamicObject(); co->hasProperty("grid"))
                    parseDrumGridObject(co->getProperty("grid"), clip.grid);
                if (!clip.id.empty()) arr_.drumClips[clip.id] = std::move(clip);
            }
        }
        if (obj->hasProperty("liveSynths")) {
            const auto& ls = obj->getProperty("liveSynths");
            auto readBinLane = [&](const char* key, std::vector<int>& dst) {
                dst.assign(arr_.bars, 0);
                if (auto* lo = ls.getDynamicObject(); lo && lo->hasProperty(key) && lo->getProperty(key).isArray()) {
                    const auto& av = lo->getProperty(key);
                    const int n = std::min(arr_.bars, av.size());
                    for (int b = 0; b < n; ++b) dst[b] = (static_cast<int>(av[b]) != 0) ? 1 : 0;
                }
            };
            readBinLane("simple", arr_.liveSimple);
            readBinLane("surge", arr_.liveSurge);
        }
        if (obj->hasProperty("loops")) {
            arr_.loops.clear();
            if (auto* lo = obj->getProperty("loops").getDynamicObject()) {
                const auto& props = lo->getProperties();
                for (int i = 0; i < props.size(); ++i) {
                    const std::string lid = props.getName(i).toString().toStdString();
                    const auto& av = props.getValueAt(i);
                    std::vector<int> lane(arr_.bars, 0);
                    if (av.isArray()) {
                        const int n = std::min(arr_.bars, av.size());
                        for (int b = 0; b < n; ++b) lane[b] = (static_cast<int>(av[b]) != 0) ? 1 : 0;
                    }
                    arr_.loops[lid] = std::move(lane);
                }
            }
        }
        if (obj->hasProperty("laneFx")) {
            if (auto* lfo = obj->getProperty("laneFx").getDynamicObject()) {
                const auto& props = lfo->getProperties();
                for (int i = 0; i < props.size(); ++i) {
                    const std::string key = props.getName(i).toString().toStdString();
                    arr_.laneFx[key] = parseLaneFx(props.getValueAt(i), arr_.laneFx[key]);
                }
            }
        }
        if (obj->hasProperty("trackMute")) {
            arr_.trackMute.clear();
            if (auto* mo = obj->getProperty("trackMute").getDynamicObject()) {
                const auto& props = mo->getProperties();
                for (int i = 0; i < props.size(); ++i)
                    arr_.trackMute[props.getName(i).toString().toStdString()] = static_cast<bool>(props.getValueAt(i));
            }
        }
        if (obj->hasProperty("trackSolo")) {
            arr_.trackSolo.clear();
            if (auto* so = obj->getProperty("trackSolo").getDynamicObject()) {
                const auto& props = so->getProperties();
                for (int i = 0; i < props.size(); ++i)
                    arr_.trackSolo[props.getName(i).toString().toStdString()] = static_cast<bool>(props.getValueAt(i));
            }
        }
    }

    updateAllLaneStripsLocked();
    return makeOk();
}

juce::var TeknoEngineHost::cmdArrangementSetLaneFx(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const std::string key = getStrProp(p, "laneKey", "");
    if (key.empty()) return makeErr("Missing laneKey");
    if (auto* obj = p.getDynamicObject()) {
        if (obj->hasProperty("fx"))
            arr_.laneFx[key] = parseLaneFx(obj->getProperty("fx"), arr_.laneFx[key]);
        if (obj->hasProperty("mute"))
            arr_.trackMute[key] = getBoolProp(p, "mute", false);
        if (obj->hasProperty("solo"))
            arr_.trackSolo[key] = getBoolProp(p, "solo", false);
    }
    updateAllLaneStripsLocked();
    return makeOk();
}

juce::var TeknoEngineHost::cmdArrangementPlay(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    const int fromBar = static_cast<int>(getNumProp(p, "fromBar", 0));
    const bool record = getBoolProp(p, "record", false);
    const int lastBar = arr_.lastOccupiedBar();
    if (record && lastBar == 0)
        return makeErr("Place at least one clip in Arrangement View before recording");

    simpleSynth_.allOff();
    if (surgeInst_ && surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
    surgePendingOffs_.clear();
    loopPool_.stopAll();
    updateAllLaneStripsLocked();

    if (record) {
        arrRecording_ = true;
        arrRecInTail_ = false;
        arrRecL_.clear();
        arrRecR_.clear();
        arrRecL_.reserve(static_cast<size_t>(std::max(1, lastBar) * (60.0 / bpm_) * 4.0 * sampleRate_) + static_cast<size_t>(sampleRate_ * 3.0));
        arrRecR_.reserve(arrRecL_.capacity());
        currentStep_ = 0;
        arrEndStep_ = lastBar * 16;
    } else {
        arrRecording_ = false;
        arrRecInTail_ = false;
        arrEndStep_ = arr_.bars * 16;
        currentStep_ = std::max(0, std::min(std::max(0, arrEndStep_ - 1), fromBar * 16));
    }
    globalStep_ = currentStep_;
    samplesUntilNextStep_ = 0.0;
    transportMode_ = TransportMode::Arrangement;
    return makeOk();
}

juce::var TeknoEngineHost::cmdArrangementStop() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    transportMode_ = TransportMode::Stopped;
    simpleSynth_.allOff();
    if (surgeInst_ && surgeApi_.allOff) surgeApi_.allOff(surgeInst_);
    surgePendingOffs_.clear();
    loopPool_.stopAll();

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    if (arrRecording_ || arrRecInTail_) {
        arrRecording_ = false;
        arrRecInTail_ = false;
        const int frames = static_cast<int>(arrRecL_.size());
        if (frames > 0) {
            auto wav = encodeStereoWav16(arrRecL_.data(), arrRecR_.data(), frames, sampleRate_);
            const std::string id = blobs_.put(std::move(wav));
            res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + id));
            res->setProperty("durationSec", static_cast<double>(frames) / sampleRate_);
        }
        arrRecL_.clear();
        arrRecR_.clear();
    }
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdArrangementRewind() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    currentStep_ = 0;
    globalStep_ = 0;
    return makeOk();
}

// ============================================================================
// Offline Renderers (2-pass seamless loops, 4-bar pattern, full arrangement)
// ============================================================================
std::string TeknoEngineHost::renderSynthLoopInternal(
    const std::string& id,
    const SynthSeqState& seq,
    double bpm,
    std::string& outErr,
    float* outPeak)
{
    double swingCopy = 8.0;
    int patchIdxCopy = 0;
    std::unordered_map<std::string, float> overridesCopy;
    SurgeMixState surgeMixCopy;
    SimpleSynthParams simpParamsCopy;
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        swingCopy = swing_;
        patchIdxCopy = surgePatchIndex_;
        overridesCopy = surgeParamOverrides_;
        surgeMixCopy = surgeMix_;
        simpParamsCopy = simpleSynth_.getParams();
    }

    double loopDur = 0.0;
    for (int s = 0; s < seq.length; ++s) loopDur += stepDurationSec(bpm, swingCopy, s);
    const int loopFrames = std::max(1, static_cast<int>(std::llround(loopDur * kDefaultSampleRate)));

    std::vector<float> passL(loopFrames, 0.0f);
    std::vector<float> passR(loopFrames, 0.0f);

    if (id == "surge") {
        if (!surgeApi_.loadIfNeeded()) {
            outErr = "libtekno_surge.dylib not available";
            return {};
        }
        const char* dataPtr = surgeApi_.dataDir.empty() ? nullptr : surgeApi_.dataDir.c_str();
        TeknoSurgeInstance* offInst = surgeApi_.create(static_cast<int>(kDefaultSampleRate), dataPtr);
        if (!offInst) {
            outErr = "Failed to create offline Surge XT instance";
            return {};
        }
        if (surgeApi_.loadPatch) surgeApi_.loadPatch(offInst, patchIdxCopy);
        if (surgeApi_.setTempo) surgeApi_.setTempo(offInst, bpm);
        for (const auto& [pname, pval] : overridesCopy) {
            const int pidx = surgeApi_.paramIndex(offInst, pname.c_str());
            if (pidx >= 0) surgeApi_.setParam01(offInst, pidx, pval);
        }

        const float vol = static_cast<float>(surgeMixCopy.vol / 100.0);
        // 2-pass seamless loop render: discard pass 0 (warms FX/envelopes), capture pass 1
        for (int pass = 0; pass < 2; ++pass) {
            int frameCursor = 0;
            for (int s = 0; s < seq.length; ++s) {
                const double durSec = stepDurationSec(bpm, swingCopy, s);
                const int stepFrames = std::max(1, static_cast<int>(std::llround(durSec * kDefaultSampleRate)));
                const int gateFrames = std::max(1, static_cast<int>(std::llround(durSec * (seq.gate / 100.0) * kDefaultSampleRate)));

                std::vector<int> triggered;
                for (int semi = 0; semi < kSynthRows; ++semi) {
                    const int v = seq.grid[semi][s];
                    if (v > 0) {
                        const int key = 12 * (surgeMixCopy.octave + 1) + semi;
                        surgeApi_.noteOn(offInst, key, v == 2 ? 115 : 88);
                        triggered.push_back(key);
                    }
                }

                int done = 0;
                while (done < stepFrames) {
                    const int chunk = std::min(256, stepFrames - done);
                    std::vector<float> tmpL(chunk, 0.0f), tmpR(chunk, 0.0f);
                    surgeApi_.render(offInst, tmpL.data(), tmpR.data(), chunk);
                    if (pass == 1) {
                        for (int i = 0; i < chunk && (frameCursor + i) < loopFrames; ++i) {
                            passL[frameCursor + i] = tmpL[i] * vol;
                            passR[frameCursor + i] = tmpR[i] * vol;
                        }
                    }
                    if (done < gateFrames && (done + chunk) >= gateFrames) {
                        for (int k : triggered) surgeApi_.noteOff(offInst, k);
                    }
                    done += chunk;
                    frameCursor += chunk;
                }
            }
        }
        surgeApi_.destroy(offInst);
    } else {
        SimpleSynthEngine offSynth;
        offSynth.prepare(kDefaultSampleRate);
        offSynth.setParams(simpParamsCopy);

        // 2-pass seamless render: keep pass 1 with natural wrap tail
        for (int pass = 0; pass < 2; ++pass) {
            int frameCursor = 0;
            for (int s = 0; s < seq.length; ++s) {
                const double durSec = stepDurationSec(bpm, swingCopy, s);
                const int stepFrames = std::max(1, static_cast<int>(std::llround(durSec * kDefaultSampleRate)));
                const double gateSec = std::max(0.02, durSec * (seq.gate / 100.0));
                for (int semi = 0; semi < kSynthRows; ++semi) {
                    const int v = seq.grid[semi][s];
                    if (v > 0) offSynth.noteOn(semi, v == 2 ? 1.15f : 0.85f, -1, gateSec);
                }
                for (int i = 0; i < stepFrames; ++i) {
                    float oL = 0.0f, oR = 0.0f, dL = 0.0f, dR = 0.0f, rL = 0.0f, rR = 0.0f;
                    offSynth.renderSample(oL, oR, dL, dR, rL, rR);
                    if (pass == 1 && (frameCursor + i) < loopFrames) {
                        passL[frameCursor + i] = oL;
                        passR[frameCursor + i] = oR;
                    }
                }
                frameCursor += stepFrames;
            }
        }
    }

    if (outPeak) *outPeak = computePeak(passL.data(), passR.data(), loopFrames);
    for (int i = 0; i < loopFrames; ++i) {
        passL[i] = std::max(-1.0f, std::min(1.0f, passL[i]));
        passR[i] = std::max(-1.0f, std::min(1.0f, passR[i]));
    }
    if (outPeak) *outPeak = std::min(1.0f, *outPeak);
    auto wav = encodeStereoWav16(passL.data(), passR.data(), loopFrames, kDefaultSampleRate);
    return blobs_.put(std::move(wav));
}

juce::var TeknoEngineHost::cmdSynthSeqRenderLoop(const juce::var& p) {
    std::string id;
    SynthSeqState seq;
    double bpm;
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        id = getStrProp(p, "id", "simple");
        bpm = getNumProp(p, "bpm", bpm_);
        seq = parseSynthSeq(p, id == "surge" ? surgeSeq_ : simpleSeq_);
    }

    std::string err;
    const std::string blobId = renderSynthLoopInternal(id, seq, bpm, err);
    if (blobId.empty()) return makeErr(err);

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + blobId));
    res->setProperty("steps", seq.length);
    res->setProperty("bpm", bpm);
    res->setProperty("sampleRate", static_cast<int>(kDefaultSampleRate));
    return juce::var(res);
}

std::string TeknoEngineHost::renderPatternWavInternal(int totalSteps, float* outPeak) {
    double bpm, swing;
    int stepsLen, activeBank;
    MasterFxState fx;
    std::unordered_map<std::string, std::shared_ptr<SampleBufferData>> samplesCopy;
    std::unordered_map<std::string, DrumTrackParam> tracksCopy;
    std::vector<DrumPattern> bankCopy;
    SimpleSynthParams simpParams;
    SynthSeqState simpSeqCopy, surgeSeqCopy;
    SurgeMixState surgeMixCopy;
    std::unordered_map<std::string, FrozenLoopData> loopsCopy;

    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        bpm = bpm_;
        swing = swing_;
        stepsLen = stepsLen_;
        activeBank = activeBank_;
        fx = masterFx_;
        samplesCopy = samples_;
        tracksCopy = tracks_;
        bankCopy = bank_;
        simpParams = simpleSynth_.getParams();
        simpSeqCopy = simpleSeq_;
        surgeSeqCopy = surgeSeq_;
        surgeMixCopy = surgeMix_;
        loopsCopy = loops_;
    }

    std::shared_ptr<SampleBufferData> surgeLoopAudio;
    if (surgeSeqCopy.enabled && surgeSeqCopy.hasNotes()) {
        std::string serr;
        const std::string bid = renderSynthLoopInternal("surge", surgeSeqCopy, bpm, serr);
        if (!bid.empty()) {
            std::vector<uint8_t> wavBytes;
            if (blobs_.get(bid, wavBytes))
                surgeLoopAudio = decodeWavToSample(wavBytes, kDefaultSampleRate, "pat_surge_render", "Surge");
        }
    }

    DrumVoicePool offDrums;
    KickPunchBus offKick;
    SimpleSynthEngine offSynth;
    LoopPlayerPool offLoops;
    MasterFxBus offMaster;
    offDrums.prepare(kDefaultSampleRate);
    offKick.prepare(kDefaultSampleRate);
    offSynth.prepare(kDefaultSampleRate);
    offSynth.setParams(simpParams);
    offLoops.prepare(kDefaultSampleRate);
    offMaster.prepare(kDefaultSampleRate);
    offMaster.updateParams(fx, bpm);

    const int nSteps = std::max(1, totalSteps);
    double totalDur = 0.0;
    for (int s = 0; s < nSteps; ++s) totalDur += stepDurationSec(bpm, swing, s);
    const int tailFrames = static_cast<int>(kDefaultSampleRate * 1.5);
    const int totalFrames = static_cast<int>(std::ceil(totalDur * kDefaultSampleRate)) + tailFrames;

    std::vector<float> outL(totalFrames, 0.0f);
    std::vector<float> outR(totalFrames, 0.0f);

    int cursor = 0;
    for (int s = 0; s < nSteps; ++s) {
        const int patStep = s % std::max(1, stepsLen);
        const double durSec = stepDurationSec(bpm, swing, patStep);
        const int stepFrames = std::max(1, static_cast<int>(std::llround(durSec * kDefaultSampleRate)));

        if (activeBank >= 0 && activeBank < static_cast<int>(bankCopy.size())) {
            triggerDrumGridStep(bankCopy[activeBank].grid, patStep, false, nullptr, offDrums, samplesCopy, tracksCopy);
        }
        if (simpSeqCopy.enabled && simpSeqCopy.hasNotes()) {
            handleStepSimpleSynth(simpSeqCopy, patStep, durSec, offSynth);
        }
        if (surgeLoopAudio && surgeSeqCopy.length > 0 && (s % surgeSeqCopy.length) == 0) {
            offLoops.trigger("live:surge", surgeLoopAudio, bpm, bpm, false);
        }
        for (const auto& [lid, loop] : loopsCopy) {
            if (!loop.mute && loop.steps > 0 && (s % loop.steps) == 0) {
                offLoops.trigger(lid, loop.audio, loop.bpm, bpm, false);
            }
        }

        for (int i = 0; i < stepFrames && (cursor + i) < totalFrames; ++i) {
            float kL = 0.0f, kR = 0.0f, oL = 0.0f, oR = 0.0f, ddL = 0.0f, ddR = 0.0f, drL = 0.0f, drR = 0.0f;
            offDrums.renderSample(kL, kR, oL, oR, ddL, ddR, drL, drR);
            auto kp = offKick.process(kL, kR);

            float sL = 0.0f, sR = 0.0f, sdL = 0.0f, sdR = 0.0f, srL = 0.0f, srR = 0.0f;
            offSynth.renderSample(sL, sR, sdL, sdR, srL, srR);

            float dryL = kp.l + oL + sL, dryR = kp.r + oR + sR;
            float dlyL = ddL + sdL, dlyR = ddR + sdR;
            float revL = drL + srL, revR = drR + srR;

            if (surgeLoopAudio) {
                float sgL = 0.0f, sgR = 0.0f;
                offLoops.advanceAndRender("live:surge", bpm, sgL, sgR);
                dryL += sgL;
                dryR += sgR;
                dlyL += sgL * static_cast<float>(surgeMixCopy.dly / 100.0);
                dlyR += sgR * static_cast<float>(surgeMixCopy.dly / 100.0);
                revL += sgL * static_cast<float>(surgeMixCopy.rev / 100.0);
                revR += sgR * static_cast<float>(surgeMixCopy.rev / 100.0);
            }

            for (const auto& [lid, loop] : loopsCopy) {
                if (loop.mute) continue;
                float lL = 0.0f, lR = 0.0f;
                offLoops.advanceAndRender(lid, bpm, lL, lR);
                const float g = static_cast<float>(loop.vol);
                lL *= g;
                lR *= g;
                dryL += lL;
                dryR += lR;
                if (loop.delayOn) { dlyL += lL * 0.34f; dlyR += lR * 0.34f; }
                if (loop.revOn) { revL += lL * 0.28f; revR += lR * 0.28f; }
            }

            auto m = offMaster.process(dryL, dryR, dlyL, dlyR, revL, revR);
            outL[cursor + i] = m.l;
            outR[cursor + i] = m.r;
        }
        cursor += stepFrames;
    }

    for (int i = cursor; i < totalFrames; ++i) {
        float kL = 0.0f, kR = 0.0f, oL = 0.0f, oR = 0.0f, ddL = 0.0f, ddR = 0.0f, drL = 0.0f, drR = 0.0f;
        offDrums.renderSample(kL, kR, oL, oR, ddL, ddR, drL, drR);
        auto kp = offKick.process(kL, kR);
        float sL = 0.0f, sR = 0.0f, sdL = 0.0f, sdR = 0.0f, srL = 0.0f, srR = 0.0f;
        offSynth.renderSample(sL, sR, sdL, sdR, srL, srR);
        auto m = offMaster.process(kp.l + oL + sL, kp.r + oR + sR, ddL + sdL, ddR + sdR, drL + srL, drR + srR);
        outL[i] = m.l;
        outR[i] = m.r;
    }

    if (outPeak) *outPeak = computePeak(outL.data(), outR.data(), totalFrames);
    auto wav = encodeStereoWav16(outL.data(), outR.data(), totalFrames, kDefaultSampleRate);
    return blobs_.put(std::move(wav));
}

juce::var TeknoEngineHost::cmdExportPatternWav(const juce::var& p) {
    const int totalSteps = static_cast<int>(getNumProp(p, "totalSteps", 64));
    const std::string blobId = renderPatternWavInternal(totalSteps);
    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + blobId));
    return juce::var(res);
}

std::string TeknoEngineHost::renderArrangementWavInternal(int endBarReq, double& outDurationSec, std::string& outErr) {
    ArrangementState arrCopy;
    double bpm, swing;
    int stepsLen;
    MasterFxState fx;
    std::unordered_map<std::string, std::shared_ptr<SampleBufferData>> samplesCopy;
    std::unordered_map<std::string, DrumTrackParam> tracksCopy;
    std::vector<DrumPattern> bankCopy;
    SimpleSynthParams simpParams;
    SynthSeqState simpSeqCopy, surgeSeqCopy;
    SurgeMixState surgeMixCopy;
    std::unordered_map<std::string, FrozenLoopData> loopsCopy;

    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        arrCopy = arr_;
        bpm = bpm_;
        swing = swing_;
        stepsLen = stepsLen_;
        fx = masterFx_;
        samplesCopy = samples_;
        tracksCopy = tracks_;
        bankCopy = bank_;
        simpParams = simpleSynth_.getParams();
        simpSeqCopy = simpleSeq_;
        surgeSeqCopy = surgeSeq_;
        surgeMixCopy = surgeMix_;
        loopsCopy = loops_;
    }

    const int endBar = endBarReq > 0 ? endBarReq : arrCopy.lastOccupiedBar();
    if (endBar <= 0) {
        outErr = "Arrangement is empty";
        return {};
    }

    std::vector<std::string> loopIds;
    for (const auto& [lid, _] : loopsCopy) loopIds.push_back(lid);

    // Pre-render live Surge XT loop if used
    std::shared_ptr<SampleBufferData> surgeLoopAudio;
    bool surgeUsed = false;
    for (int b = 0; b < endBar && b < static_cast<int>(arrCopy.liveSurge.size()); ++b)
        if (arrCopy.liveSurge[b]) { surgeUsed = true; break; }
    if (surgeUsed && surgeSeqCopy.hasNotes() && arrCopy.isLaneAudible("live:surge", loopIds)) {
        std::string serr;
        const std::string bid = renderSynthLoopInternal("surge", surgeSeqCopy, bpm, serr);
        if (!bid.empty()) {
            std::vector<uint8_t> wavBytes;
            if (blobs_.get(bid, wavBytes))
                surgeLoopAudio = decodeWavToSample(wavBytes, kDefaultSampleRate, "live_surge_render", "Surge");
        }
    }

    DrumVoicePool offDrums;
    KickPunchBus offKick;
    SimpleSynthEngine offSynth;
    LoopPlayerPool offLoops;
    MasterFxBus offMaster;
    offDrums.prepare(kDefaultSampleRate);
    offKick.prepare(kDefaultSampleRate);
    offSynth.prepare(kDefaultSampleRate);
    offSynth.setParams(simpParams);
    offLoops.prepare(kDefaultSampleRate);
    offMaster.prepare(kDefaultSampleRate);
    offMaster.updateParams(fx, bpm);

    std::unordered_map<std::string, LaneStripBus> offBuses;
    auto initBus = [&](const std::string& key, const LaneFxState* base = nullptr) {
        LaneStripBus b;
        b.prepare(kDefaultSampleRate);
        LaneFxState lfx;
        auto it = arrCopy.laneFx.find(key);
        if (it != arrCopy.laneFx.end()) lfx = it->second;
        else if (base) lfx = *base;
        b.update(lfx, arrCopy.isLaneAudible(key, loopIds));
        offBuses[key] = b;
    };
    initBus("drums");
    initBus("live:simple");
    initBus("live:surge");
    for (const auto& [lid, loop] : loopsCopy) {
        LaneFxState base;
        base.vol = loop.vol;
        base.dly = loop.delayOn ? 45.0 : 0.0;
        base.rev = loop.revOn ? 38.0 : 0.0;
        initBus(lid, &base);
    }

    const int totalSteps = endBar * 16;
    double trackDur = 0.0;
    for (int s = 0; s < totalSteps; ++s) trackDur += stepDurationSec(bpm, swing, s);
    outDurationSec = trackDur;
    const int tailFrames = static_cast<int>(std::llround(2.0 * kDefaultSampleRate));
    const int totalFrames = static_cast<int>(std::ceil(trackDur * kDefaultSampleRate)) + tailFrames;

    std::vector<float> outL(totalFrames, 0.0f);
    std::vector<float> outR(totalFrames, 0.0f);

    int cursor = 0;
    for (int s = 0; s < totalSteps; ++s) {
        const int bar = s / 16;
        const int stepInBar = s % 16;
        const double durSec = stepDurationSec(bpm, swing, s);
        const int stepFrames = std::max(1, static_cast<int>(std::llround(durSec * kDefaultSampleRate)));

        // Drums
        if (arrCopy.isLaneAudible("drums", loopIds) && bar < static_cast<int>(arrCopy.drums.size())) {
            const auto& ref = arrCopy.drums[bar];
            if (!ref.isEmpty) {
                if (ref.isClip) {
                    auto cIt = arrCopy.drumClips.find(ref.clipId);
                    if (cIt != arrCopy.drumClips.end()) {
                        const int run = consecutiveDrumRun(arrCopy, bar, ref);
                        const int patStep = (cIt->second.stepsLen == 32) ? ((run % 2) * 16 + stepInBar) : stepInBar;
                        triggerDrumGridStep(cIt->second.grid, patStep, true, nullptr, offDrums, samplesCopy, tracksCopy);
                    }
                } else if (ref.bankIndex >= 0 && ref.bankIndex < static_cast<int>(bankCopy.size())) {
                    const int run = consecutiveDrumRun(arrCopy, bar, ref);
                    const int patStep = (stepsLen == 32) ? ((run % 2) * 16 + stepInBar) : stepInBar;
                    triggerDrumGridStep(bankCopy[ref.bankIndex].grid, patStep, false, nullptr, offDrums, samplesCopy, tracksCopy);
                }
            }
        }

        // Live Simple Synth
        if (bar < static_cast<int>(arrCopy.liveSimple.size()) && arrCopy.liveSimple[bar] && simpSeqCopy.hasNotes()) {
            const int seqStep = consecutiveBinaryRun(arrCopy.liveSimple, bar) * 16 + stepInBar;
            handleStepSimpleSynth(simpSeqCopy, seqStep, durSec, offSynth);
        }

        // Live Surge pre-rendered loop
        if (surgeLoopAudio && bar < static_cast<int>(arrCopy.liveSurge.size()) && arrCopy.liveSurge[bar]) {
            const int run = consecutiveBinaryRun(arrCopy.liveSurge, bar);
            const bool trig = (surgeSeqCopy.length == 8 && (stepInBar == 0 || stepInBar == 8)) ||
                              (surgeSeqCopy.length == 16 && stepInBar == 0) ||
                              (surgeSeqCopy.length == 32 && stepInBar == 0 && run % 2 == 0);
            if (trig) offLoops.trigger("live:surge", surgeLoopAudio, bpm, bpm, false);
        } else if (stepInBar == 0) {
            offLoops.stop("live:surge");
        }

        // Frozen Loops
        for (const auto& [lid, loop] : loopsCopy) {
            auto lIt = arrCopy.loops.find(lid);
            const bool hasClip = (lIt != arrCopy.loops.end() && bar < static_cast<int>(lIt->second.size()) && lIt->second[bar] != 0);
            if (!hasClip) {
                if (stepInBar == 0) offLoops.stop(lid);
                continue;
            }
            if ((loop.steps == 8 && (stepInBar == 0 || stepInBar == 8)) ||
                (loop.steps == 16 && stepInBar == 0) ||
                (loop.steps == 32 && stepInBar == 0 && consecutiveBinaryRun(lIt->second, bar) % 2 == 0)) {
                offLoops.trigger(lid, loop.audio, loop.bpm, bpm, false);
            }
        }

        for (int i = 0; i < stepFrames && (cursor + i) < totalFrames; ++i) {
            float mDryL = 0.0f, mDryR = 0.0f, mDlyL = 0.0f, mDlyR = 0.0f, mRevL = 0.0f, mRevR = 0.0f;

            float kL = 0.0f, kR = 0.0f, oL = 0.0f, oR = 0.0f, ddL = 0.0f, ddR = 0.0f, drL = 0.0f, drR = 0.0f;
            offDrums.renderSample(kL, kR, oL, oR, ddL, ddR, drL, drR);
            auto kp = offKick.process(kL, kR);
            offBuses["drums"].processAndRoute(kp.l + oL, kp.r + oR, ddL, ddR, drL, drR, mDryL, mDryR, mDlyL, mDlyR, mRevL, mRevR);

            float sL = 0.0f, sR = 0.0f, sdL = 0.0f, sdR = 0.0f, srL = 0.0f, srR = 0.0f;
            offSynth.renderSample(sL, sR, sdL, sdR, srL, srR);
            offBuses["live:simple"].processAndRoute(sL, sR, sdL, sdR, srL, srR, mDryL, mDryR, mDlyL, mDlyR, mRevL, mRevR);

            float sgL = 0.0f, sgR = 0.0f;
            offLoops.advanceAndRender("live:surge", bpm, sgL, sgR);
            offBuses["live:surge"].processAndRoute(sgL, sgR,
                                                   sgL * static_cast<float>(surgeMixCopy.dly / 100.0),
                                                   sgR * static_cast<float>(surgeMixCopy.dly / 100.0),
                                                   sgL * static_cast<float>(surgeMixCopy.rev / 100.0),
                                                   sgR * static_cast<float>(surgeMixCopy.rev / 100.0),
                                                   mDryL, mDryR, mDlyL, mDlyR, mRevL, mRevR);

            for (const auto& [lid, _] : loopsCopy) {
                float lL = 0.0f, lR = 0.0f;
                offLoops.advanceAndRender(lid, bpm, lL, lR);
                if (lL != 0.0f || lR != 0.0f)
                    offBuses[lid].processAndRoute(lL, lR, 0.0f, 0.0f, 0.0f, 0.0f, mDryL, mDryR, mDlyL, mDlyR, mRevL, mRevR);
            }

            auto m = offMaster.process(mDryL, mDryR, mDlyL, mDlyR, mRevL, mRevR);
            outL[cursor + i] = m.l;
            outR[cursor + i] = m.r;
        }
        cursor += stepFrames;
    }

    // FX tail
    for (int i = cursor; i < totalFrames; ++i) {
        auto m = offMaster.process(0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f);
        outL[i] = m.l;
        outR[i] = m.r;
    }

    auto wav = encodeStereoWav16(outL.data(), outR.data(), totalFrames, kDefaultSampleRate);
    return blobs_.put(std::move(wav));
}

juce::var TeknoEngineHost::cmdExportArrangementWav(const juce::var& p) {
    const int endBar = static_cast<int>(getNumProp(p, "endBar", 0));
    double dur = 0.0;
    std::string err;
    const std::string blobId = renderArrangementWavInternal(endBar, dur, err);
    if (blobId.empty()) return makeErr(err);

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + blobId));
    res->setProperty("durationSec", dur);
    return juce::var(res);
}

// ============================================================================
// Vocal Lab
// ============================================================================
juce::var TeknoEngineHost::cmdVocalLoadBuffer(const juce::var& p) {
    const std::string id = getStrProp(p, "id", "vocal");
    const std::string b64 = getStrProp(p, "b64Wav", getStrProp(p, "b64", ""));
    if (b64.empty()) return makeErr("vocal.loadBuffer requires b64Wav");

    auto bytes = decodeBase64(b64);
    auto sample = decodeWavToSample(bytes, sampleRate_, id, id);
    if (!sample) return makeErr("Failed to decode vocal buffer WAV");

    std::lock_guard<std::mutex> lock(stateMutex_);
    vocalBuffer_ = sample;
    return makeOk();
}

juce::var TeknoEngineHost::cmdVocalPlayPreview(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (!vocalBuffer_) return makeErr("No vocal buffer loaded");
    if (auto* obj = p.getDynamicObject(); obj && obj->hasProperty("fx"))
        vocalFx_ = parseVocalFx(obj->getProperty("fx"), vocalFx_);
    const double bpm = getNumProp(p, "bpm", bpm_);
    vocalEngine_.start(vocalBuffer_, vocalFx_, bpm);
    vocalWasPlaying_ = true;
    return makeOk();
}

juce::var TeknoEngineHost::cmdVocalUpdateLiveFx(const juce::var& p) {
    std::lock_guard<std::mutex> lock(stateMutex_);
    if (auto* obj = p.getDynamicObject(); obj && obj->hasProperty("fx"))
        vocalFx_ = parseVocalFx(obj->getProperty("fx"), vocalFx_);
    const double bpm = getNumProp(p, "bpm", bpm_);
    vocalEngine_.updateFx(vocalFx_, bpm);
    return makeOk();
}

juce::var TeknoEngineHost::cmdVocalStopPreview() {
    std::lock_guard<std::mutex> lock(stateMutex_);
    vocalEngine_.stop();
    vocalWasPlaying_ = false;
    return makeOk();
}

juce::var TeknoEngineHost::cmdVocalRenderOffline(const juce::var& p) {
    std::shared_ptr<SampleBufferData> buf;
    VocalFxState fx;
    double bpm;
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        buf = vocalBuffer_;
        fx = vocalFx_;
        bpm = getNumProp(p, "bpm", bpm_);
    }
    if (!buf) return makeErr("No vocal buffer loaded");
    if (auto* obj = p.getDynamicObject(); obj && obj->hasProperty("fx"))
        fx = parseVocalFx(obj->getProperty("fx"), fx);
    const std::string mode = getStrProp(p, "mode", "wav");
    const int loopSteps = static_cast<int>(getNumProp(p, "loopSteps", fx.loopSteps));

    double dur = 0.0;
    auto wav = renderVocalOfflineWav(buf, fx, bpm, mode, loopSteps, kDefaultSampleRate, dur);
    const std::string id = blobs_.put(std::move(wav));

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + id));
    res->setProperty("durationSec", dur);
    res->setProperty("steps", mode == "loop" ? loopSteps : 0);
    return juce::var(res);
}

// ============================================================================
// CoreAudio Input Recorder
// ============================================================================
juce::var TeknoEngineHost::cmdRecorderListDevices() {
    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    juce::Array<juce::var> list;
    if (engine_) {
        auto& adm = engine_->getDeviceManager().deviceManager;
        if (auto* type = adm.getCurrentDeviceTypeObject()) {
            type->scanForDevices();
            auto names = type->getDeviceNames(true);
            for (const auto& name : names) {
                auto* d = new juce::DynamicObject();
                d->setProperty("id", name);
                d->setProperty("label", name);
                list.add(juce::var(d));
            }
        }
    }
    res->setProperty("devices", list);
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdRecorderArm(const juce::var& p) {
    if (!engine_) return makeErr("Audio engine not initialized");
    const std::string deviceId = getStrProp(p, "deviceId", "");
    const bool monitor = getBoolProp(p, "monitor", false);

    auto& adm = engine_->getDeviceManager().deviceManager;
    juce::AudioDeviceManager::AudioDeviceSetup setup;
    adm.getAudioDeviceSetup(setup);
    if (!deviceId.empty())
        setup.inputDeviceName = juce::String(deviceId);
    setup.useDefaultInputChannels = true;
    adm.setAudioDeviceSetup(setup, true);

    {
        std::lock_guard<std::mutex> lock(recMutex_);
        recMonitor_ = monitor;
        recArmed_ = true;
        recCapturing_ = false;
        if (auto* dev = adm.getCurrentAudioDevice())
            recSampleRate_ = dev->getCurrentSampleRate();
    }
    adm.addAudioCallback(this);
    return makeOk();
}

juce::var TeknoEngineHost::cmdRecorderSetMonitor(const juce::var& p) {
    std::lock_guard<std::mutex> lock(recMutex_);
    recMonitor_ = getBoolProp(p, "monitor", false);
    return makeOk();
}

juce::var TeknoEngineHost::cmdRecorderDisarm() {
    if (engine_)
        engine_->getDeviceManager().deviceManager.removeAudioCallback(this);
    std::lock_guard<std::mutex> lock(recMutex_);
    recArmed_ = false;
    recCapturing_ = false;
    recMonitor_ = false;
    return makeOk();
}

juce::var TeknoEngineHost::cmdRecorderStart() {
    std::lock_guard<std::mutex> lock(recMutex_);
    recRawL_.clear();
    recRawR_.clear();
    recElapsedSec_.store(0.0, std::memory_order_relaxed);
    recCapturing_ = true;
    return makeOk();
}

juce::var TeknoEngineHost::cmdRecorderStop() {
    std::vector<float> l, r;
    double sr;
    {
        std::lock_guard<std::mutex> lock(recMutex_);
        recCapturing_ = false;
        l = recRawL_;
        r = recRawR_;
        sr = recSampleRate_;
    }

    const int frames = static_cast<int>(l.size());
    auto wav = encodeStereoWav16(l.data(), r.data(), frames, sr);
    const std::string id = blobs_.put(std::move(wav));

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("rawBlobUrl", juce::String("tekno-audio://blob/" + id));
    res->setProperty("durationSec", static_cast<double>(frames) / std::max(8000.0, sr));
    res->setProperty("sampleRate", static_cast<int>(std::llround(sr)));
    return juce::var(res);
}

juce::var TeknoEngineHost::cmdRecorderProcess(const juce::var& p) {
    const bool trim = getBoolProp(p, "trim", true);
    const bool normalize = getBoolProp(p, "normalize", true);

    std::vector<float> l, r;
    double sr;
    {
        std::lock_guard<std::mutex> lock(recMutex_);
        l = recRawL_;
        r = recRawR_;
        sr = recSampleRate_;
    }
    if (l.empty()) return makeErr("No recorded audio buffer available");

    int startIdx = 0;
    int endIdx = static_cast<int>(l.size());
    if (trim) {
        const float thresh = 0.012f;
        const int pad = static_cast<int>(std::llround(0.015 * sr));
        int first = -1, last = -1;
        for (int i = 0; i < endIdx; ++i) {
            if (std::abs(l[i]) >= thresh || std::abs(r[i]) >= thresh) {
                if (first < 0) first = i;
                last = i;
            }
        }
        if (first >= 0 && last >= first) {
            startIdx = std::max(0, first - pad);
            endIdx = std::min(static_cast<int>(l.size()), last + pad);
        }
    }

    const int len = std::max(1, endIdx - startIdx);
    std::vector<float> outL(l.begin() + startIdx, l.begin() + startIdx + len);
    std::vector<float> outR(r.begin() + startIdx, r.begin() + startIdx + len);

    if (normalize) {
        const float peak = computePeak(outL.data(), outR.data(), len);
        if (peak > 1e-5f) {
            const float target = std::pow(10.0f, -1.0f / 20.0f); // -1 dBFS
            const float g = target / peak;
            for (int i = 0; i < len; ++i) {
                outL[i] *= g;
                outR[i] *= g;
            }
        }
    }

    auto wav = encodeStereoWav16(outL.data(), outR.data(), len, sr);
    const std::string id = blobs_.put(std::move(wav));

    auto* res = new juce::DynamicObject();
    res->setProperty("ok", true);
    res->setProperty("blobUrl", juce::String("tekno-audio://blob/" + id));
    res->setProperty("durationSec", static_cast<double>(len) / std::max(8000.0, sr));
    res->setProperty("sampleRate", static_cast<int>(std::llround(sr)));
    return juce::var(res);
}

// ============================================================================
// Headless Self-Test (--self-test)
// ============================================================================
int TeknoEngineHost::runSelfTest() {
    auto* report = new juce::DynamicObject();
    bool allOk = true;

    loadFactorySamplesIfNeeded();
    const int sampleCount = static_cast<int>(samples_.size());
    report->setProperty("sampleCount", sampleCount);
    if (sampleCount < 25) {
        allOk = false;
        report->setProperty("sampleError", "Expected >= 25 factory samples");
    }

    // 1. Pattern WAV render (4 bars = 64 steps)
    float patPeak = 0.0f;
    const std::string patBlobId = renderPatternWavInternal(64, &patPeak);
    std::vector<uint8_t> patWav;
    blobs_.get(patBlobId, patWav);
    const bool patOk = (patWav.size() > 44 && patPeak > 0.01f);
    allOk = allOk && patOk;
    report->setProperty("patternWavBytes", static_cast<int>(patWav.size()));
    report->setProperty("patternPeak", static_cast<double>(patPeak));
    report->setProperty("patternOk", patOk);

    // 2. Simple Synth loop render (16 steps)
    SynthSeqState testSeq;
    testSeq.enabled = true;
    testSeq.length = 16;
    testSeq.gate = 65.0;
    testSeq.grid[0][0] = 2;
    testSeq.grid[3][4] = 1;
    testSeq.grid[7][8] = 2;
    testSeq.grid[10][12] = 1;
    std::string simpErr;
    float simpPeak = 0.0f;
    const std::string simpBlobId = renderSynthLoopInternal("simple", testSeq, bpm_, simpErr, &simpPeak);
    std::vector<uint8_t> simpWav;
    blobs_.get(simpBlobId, simpWav);
    const bool simpOk = (simpWav.size() > 44 && simpPeak > 0.01f);
    allOk = allOk && simpOk;
    report->setProperty("simpleSynthWavBytes", static_cast<int>(simpWav.size()));
    report->setProperty("simpleSynthPeak", static_cast<double>(simpPeak));
    report->setProperty("simpleSynthOk", simpOk);

    // 3. Surge XT loop render if libtekno_surge.dylib is present
    const bool surgeAvailable = surgeApi_.loadIfNeeded();
    report->setProperty("surgeAvailable", surgeAvailable);
    if (surgeAvailable) {
        std::string surgeErr;
        float surgePeak = 0.0f;
        const std::string surgeBlobId = renderSynthLoopInternal("surge", testSeq, bpm_, surgeErr, &surgePeak);
        std::vector<uint8_t> surgeWav;
        if (!surgeBlobId.empty()) blobs_.get(surgeBlobId, surgeWav);
        const bool surgeOk = (surgeWav.size() > 44 && surgePeak > 0.01f);
        allOk = allOk && surgeOk;
        report->setProperty("surgeWavBytes", static_cast<int>(surgeWav.size()));
        report->setProperty("surgePeak", static_cast<double>(surgePeak));
        report->setProperty("surgeOk", surgeOk);
        if (!surgeErr.empty()) report->setProperty("surgeError", juce::String(surgeErr));
    }

    report->setProperty("ok", allOk);
    std::cout << juce::JSON::toString(juce::var(report), true).toStdString() << std::endl;
    return allOk ? 0 : 1;
}

} // namespace tekno

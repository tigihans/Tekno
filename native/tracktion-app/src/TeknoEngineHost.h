#pragma once

#include "TeknoDsp.h"
#include "TeknoSurgeLoader.h"
#include "TeknoTypes.h"

#include <tracktion_engine/tracktion_engine.h>
#include <juce_audio_devices/juce_audio_devices.h>

#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace tekno {

class TeknoEngineHost;

class TeknoRackPlugin : public tracktion::engine::Plugin {
public:
    static const char* getPluginName() { return "TEkno Rack Host"; }
    static const char* xmlTypeName;

    explicit TeknoRackPlugin(tracktion::engine::PluginCreationInfo info);
    ~TeknoRackPlugin() override;

    void setHost(TeknoEngineHost* host) noexcept { host_.store(host, std::memory_order_release); }

    juce::String getName() const override { return getPluginName(); }
    juce::String getPluginType() override { return xmlTypeName; }
    juce::String getSelectableDescription() override { return getName(); }
    bool isSynth() override { return true; }
    bool producesAudioWhenNoAudioInput() override { return true; }
    BusLayout getBusses() const override { return BusLayout::singleStereoInOut(); }

    void initialise(const tracktion::engine::PluginInitialisationInfo& info) override;
    void deinitialise() override {}
    void applyToBuffer(const tracktion::engine::PluginRenderContext& fc) override;
    void restorePluginStateFromValueTree(const juce::ValueTree&) override {}

private:
    std::atomic<TeknoEngineHost*> host_ { nullptr };
    double sampleRate_ = kDefaultSampleRate;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TeknoRackPlugin)
};

class TeknoEngineHost : private juce::AudioIODeviceCallback,
                        private juce::MidiInputCallback {
public:
    explicit TeknoEngineHost(bool headless = false);
    ~TeknoEngineHost() override;

    bool isHeadless() const noexcept { return headless_; }
    double getSampleRate() const noexcept { return sampleRate_; }

    // Called from Tracktion Engine's real-time audio thread inside TeknoRackPlugin
    void setAudioSampleRate(double sr) noexcept;
    void processAudioBlock(float* outL, float* outR, int numFrames) noexcept;

    // Main IPC dispatcher (returns JSON-compatible juce::var object with ok: true/false)
    juce::var handleCommand(const juce::String& cmd, const juce::var& payload);

    // Binary WAV blob store lookup for tekno-audio://blob/<id>
    bool getBlob(const std::string& blobId, std::vector<uint8_t>& outBytes) const;

    // Drains pending native->JS events (called at ~60 Hz on main queue)
    std::vector<juce::var> drainEvents();

    // Headless self-test runner for --self-test
    int runSelfTest();

private:
    enum class TransportMode { Stopped = 0, Pattern = 1, Arrangement = 2 };

    struct PendingSurgeNoteOff {
        int key = 60;
        double remainingSec = 0.0;
    };

    // AudioIODeviceCallback (for CoreAudio live input recording)
    void audioDeviceIOCallbackWithContext(
        const float* const* inputChannelData, int numInputChannels,
        float* const* outputChannelData, int numOutputChannels,
        int numSamples, const juce::AudioIODeviceCallbackContext& context) override;
    void audioDeviceAboutToStart(juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;

    // MidiInputCallback
    void handleIncomingMidiMessage(juce::MidiInput* source, const juce::MidiMessage& message) override;

    // Helpers
    void initTracktionEngine();
    void loadFactorySamplesIfNeeded();
    void syncTempoToTracktion(double bpm);
    void refreshMidiDevices(bool emitEvent);
    void pushEvent(const juce::var& evt);

    void triggerDrumGridStep(
        const std::unordered_map<std::string, std::array<int, kMaxSteps>>& grid,
        int stepIdx,
        bool ignoreMute,
        StepEventData* evtOut,
        DrumVoicePool& pool,
        const std::unordered_map<std::string, std::shared_ptr<SampleBufferData>>& samples,
        const std::unordered_map<std::string, DrumTrackParam>& tracks);

    void fireCurrentStep(StepEventData& evtOut);
    void handleStepSimpleSynth(const SynthSeqState& seq, int stepIdx, double durSec, SimpleSynthEngine& synth);
    void handleStepSurge(int stepIdx, double durSec);

    void ensureLaneStripLocked(const std::string& laneKey);
    void updateAllLaneStripsLocked();
    void finalizeLiveRecordingLocked();

    // Command handlers
    juce::var cmdEngineInit(const juce::var& p);
    juce::var cmdSamplesRegister(const juce::var& p);
    juce::var cmdSamplesRemove(const juce::var& p);
    juce::var cmdSamplesAudition(const juce::var& p);
    juce::var cmdTransportPlay(const juce::var& p);
    juce::var cmdTransportStop();
    juce::var cmdTransportSetBpm(const juce::var& p);
    juce::var cmdTransportSetSwing(const juce::var& p);
    juce::var cmdTransportSetStepsLen(const juce::var& p);
    juce::var cmdDrumsSetGrid(const juce::var& p);
    juce::var cmdDrumsSetActiveBank(const juce::var& p);
    juce::var cmdDrumsSetTrackParams(const juce::var& p);
    juce::var cmdFxSetMaster(const juce::var& p);
    juce::var cmdSimpleSynthSetParams(const juce::var& p);
    juce::var cmdSimpleSynthNoteOn(const juce::var& p);
    juce::var cmdSimpleSynthNoteOff(const juce::var& p);
    juce::var cmdSimpleSynthAudition(const juce::var& p);
    juce::var cmdSimpleSynthAllOff();
    juce::var cmdSynthSeqSetState(const juce::var& p);
    juce::var cmdSynthSeqRenderLoop(const juce::var& p);
    juce::var cmdSurgeInit();
    juce::var cmdSurgeLoadPatch(const juce::var& p);
    juce::var cmdSurgeSetParam(const juce::var& p);
    juce::var cmdSurgeSetMix(const juce::var& p);
    juce::var cmdSurgeNoteOn(const juce::var& p);
    juce::var cmdSurgeNoteOff(const juce::var& p);
    juce::var cmdSurgeAllOff();
    juce::var cmdLoopsUpsert(const juce::var& p);
    juce::var cmdLoopsUpdateMix(const juce::var& p);
    juce::var cmdLoopsRemove(const juce::var& p);
    juce::var cmdLoopsClear();
    juce::var cmdLoopsPreview(const juce::var& p);
    juce::var cmdArrangementSync(const juce::var& p);
    juce::var cmdArrangementSetLaneFx(const juce::var& p);
    juce::var cmdArrangementPlay(const juce::var& p);
    juce::var cmdArrangementStop();
    juce::var cmdArrangementRewind();
    juce::var cmdExportPatternWav(const juce::var& p);
    juce::var cmdExportArrangementWav(const juce::var& p);
    juce::var cmdVocalLoadBuffer(const juce::var& p);
    juce::var cmdVocalPlayPreview(const juce::var& p);
    juce::var cmdVocalUpdateLiveFx(const juce::var& p);
    juce::var cmdVocalStopPreview();
    juce::var cmdVocalRenderOffline(const juce::var& p);
    juce::var cmdRecorderListDevices();
    juce::var cmdRecorderArm(const juce::var& p);
    juce::var cmdRecorderSetMonitor(const juce::var& p);
    juce::var cmdRecorderDisarm();
    juce::var cmdRecorderStart();
    juce::var cmdRecorderStop();
    juce::var cmdRecorderProcess(const juce::var& p);

    // Offline render helpers
    std::string renderSynthLoopInternal(const std::string& id, const SynthSeqState& seq, double bpm, std::string& outErr, float* outPeak = nullptr);
    std::string renderPatternWavInternal(int totalSteps, float* outPeak = nullptr);
    std::string renderArrangementWavInternal(int endBar, double& outDurationSec, std::string& outErr);
    juce::var buildSurgeParamsObject(TeknoSurgeInstance* inst) const;

    static juce::var makeOk();
    static juce::var makeErr(const juce::String& msg);
    static SimpleSynthParams parseSimpleSynthParams(const juce::var& v, const SimpleSynthParams& base);
    static VocalFxState parseVocalFx(const juce::var& v, const VocalFxState& base);
    static LaneFxState parseLaneFx(const juce::var& v, const LaneFxState& base);
    static SynthSeqState parseSynthSeq(const juce::var& v, const SynthSeqState& base);

    bool headless_ = false;
    double sampleRate_ = kDefaultSampleRate;

    // Tracktion Engine core
    std::unique_ptr<tracktion::engine::Engine> engine_;
    std::unique_ptr<tracktion::engine::Edit> edit_;
    juce::File tempEditFile_;

    // Shared DSP state protected by stateMutex_ (audio thread uses try_lock / fast lock)
    mutable std::mutex stateMutex_;

    // Samples & drums
    bool factorySamplesLoaded_ = false;
    std::unordered_map<std::string, std::shared_ptr<SampleBufferData>> samples_;
    std::unordered_map<std::string, DrumTrackParam> tracks_;
    std::vector<DrumPattern> bank_;
    int activeBank_ = 0;

    // Transport & clock
    double bpm_ = 132.0;
    double swing_ = 8.0;
    int stepsLen_ = 32;
    TransportMode transportMode_ = TransportMode::Stopped;
    int currentStep_ = 0;
    int globalStep_ = 0;
    int arrEndStep_ = 0;
    double samplesUntilNextStep_ = 0.0;
    bool arrRecording_ = false;
    bool arrRecInTail_ = false;
    double arrRecTailRemainingSec_ = 0.0;
    std::vector<float> arrRecL_;
    std::vector<float> arrRecR_;

    // Master FX & DSP engines
    MasterFxState masterFx_;
    MasterFxBus masterFxBus_;
    KickPunchBus kickPunchBus_;
    DrumVoicePool drumPool_;
    SimpleSynthEngine simpleSynth_;
    SynthSeqState simpleSeq_;
    SynthSeqState surgeSeq_;
    LoopPlayerPool loopPool_;
    std::unordered_map<std::string, FrozenLoopData> loops_;
    std::unordered_map<std::string, LaneStripBus> laneBuses_;
    ArrangementState arr_;

    // Vocal Lab
    std::shared_ptr<SampleBufferData> vocalBuffer_;
    VocalFxState vocalFx_;
    VocalFxEngine vocalEngine_;
    bool vocalWasPlaying_ = false;

    // Surge XT dynamic bridge
    SurgeApi surgeApi_;
    TeknoSurgeInstance* surgeInst_ = nullptr;
    int surgePatchIndex_ = 0;
    int surgePatchCount_ = 0;
    std::vector<std::string> surgePatches_;
    std::unordered_map<std::string, float> surgeParamOverrides_;
    SurgeMixState surgeMix_;
    std::vector<PendingSurgeNoteOff> surgePendingOffs_;
    std::vector<float> surgeScratchL_;
    std::vector<float> surgeScratchR_;

    // Blob cache
    TeknoBlobStore blobs_;

    // Event queues (audio thread -> 60 Hz UI timer)
    SpscRing<StepEventData, 256> stepQueue_;
    std::mutex eventMutex_;
    std::vector<juce::var> eventQueue_;

    // Pending async transport stop info from audio thread
    std::atomic<bool> pendingStopEvent_ { false };
    int pendingStopMode_ = 0;
    std::string pendingStopBlobUrl_;
    double pendingStopDuration_ = 0.0;

    // CoreAudio input recorder state
    std::mutex recMutex_;
    bool recArmed_ = false;
    bool recMonitor_ = false;
    bool recCapturing_ = false;
    double recSampleRate_ = kDefaultSampleRate;
    std::atomic<float> recPeak_ { 0.0f };
    std::atomic<bool> recClip_ { false };
    std::atomic<double> recElapsedSec_ { 0.0 };
    std::vector<float> recRawL_;
    std::vector<float> recRawR_;
    std::vector<float> recLiveInL_;
    std::vector<float> recLiveInR_;
    std::atomic<double> lastMeterEmitMs_ { 0.0 };

    // CoreMIDI inputs
    std::mutex midiMutex_;
    std::vector<std::unique_ptr<juce::MidiInput>> midiInputs_;
    std::vector<std::string> midiDeviceNames_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TeknoEngineHost)
};

} // namespace tekno

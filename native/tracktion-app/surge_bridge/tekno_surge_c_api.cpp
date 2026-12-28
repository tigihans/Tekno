#include "tekno_surge_c_api.h"

#include "SurgeSynthesizer.h"

#include <algorithm>
#include <cstddef>
#include <memory>
#include <string>

namespace
{
struct TeknoSurgeProxy final : SurgeSynthesizer::PluginLayer
{
    void surgeParameterUpdated(const SurgeSynthesizer::ID&, float) override {}
    void surgeMacroUpdated(long, float) override {}
};
} // namespace

struct TeknoSurgeInstance
{
    TeknoSurgeProxy proxy;
    std::unique_ptr<SurgeSynthesizer> synth;
    size_t ringPos = BLOCK_SIZE;
    std::string tmpStr;
};

extern "C"
{

TEKNO_SURGE_API TeknoSurgeInstance* tekno_surge_create(int sample_rate, const char* data_dir)
{
    try
    {
        auto inst = std::make_unique<TeknoSurgeInstance>();
        inst->synth = std::make_unique<SurgeSynthesizer>(&inst->proxy, data_dir ? data_dir : "");
        inst->synth->setSamplerate(static_cast<float>(sample_rate > 0 ? sample_rate : 48000));
        inst->synth->time_data.tempo = 132.0;
        inst->synth->time_data.ppqPos = 0.0;
        return inst.release();
    }
    catch (...)
    {
        return nullptr;
    }
}

TEKNO_SURGE_API void tekno_surge_destroy(TeknoSurgeInstance* inst)
{
    delete inst;
}

TEKNO_SURGE_API int tekno_surge_patch_count(TeknoSurgeInstance* inst)
{
    if (!inst || !inst->synth)
        return 0;
    return static_cast<int>(inst->synth->storage.patch_list.size());
}

TEKNO_SURGE_API const char* tekno_surge_patch_name(TeknoSurgeInstance* inst, int patch_index)
{
    if (!inst || !inst->synth)
        return "";
    const auto& patches = inst->synth->storage.patch_list;
    const auto& categories = inst->synth->storage.patch_category;
    if (patch_index < 0 || patch_index >= static_cast<int>(patches.size()))
        return "";
    const auto& p = patches[static_cast<size_t>(patch_index)];
    if (p.category >= 0 && p.category < static_cast<int>(categories.size()))
        inst->tmpStr = categories[static_cast<size_t>(p.category)].name + " / " + p.name;
    else
        inst->tmpStr = p.name;
    return inst->tmpStr.c_str();
}

TEKNO_SURGE_API void tekno_surge_load_patch(TeknoSurgeInstance* inst, int patch_index)
{
    if (!inst || !inst->synth)
        return;
    if (patch_index < 0 || patch_index >= static_cast<int>(inst->synth->storage.patch_list.size()))
        return;
    inst->synth->loadPatch(patch_index);
}

TEKNO_SURGE_API void tekno_surge_note_on(TeknoSurgeInstance* inst, int key, int velocity)
{
    if (!inst || !inst->synth)
        return;
    inst->synth->playNote(0,
                          static_cast<char>(std::clamp(key, 0, 127)),
                          static_cast<char>(std::clamp(velocity, 0, 127)),
                          0);
}

TEKNO_SURGE_API void tekno_surge_note_off(TeknoSurgeInstance* inst, int key)
{
    if (!inst || !inst->synth)
        return;
    inst->synth->releaseNote(0, static_cast<char>(std::clamp(key, 0, 127)), 0);
}

TEKNO_SURGE_API void tekno_surge_all_off(TeknoSurgeInstance* inst)
{
    if (!inst || !inst->synth)
        return;
    inst->synth->allNotesOff();
}

TEKNO_SURGE_API void tekno_surge_set_tempo(TeknoSurgeInstance* inst, double bpm)
{
    if (!inst || !inst->synth || !(bpm > 0.0))
        return;
    inst->synth->time_data.tempo = bpm;
}

TEKNO_SURGE_API void tekno_surge_render(TeknoSurgeInstance* inst, float* out_l, float* out_r, int num_frames)
{
    if (!inst || !inst->synth || num_frames <= 0)
        return;
    for (int i = 0; i < num_frames; ++i)
    {
        if (inst->ringPos >= BLOCK_SIZE)
        {
            inst->synth->process();
            inst->ringPos = 0;
        }
        if (out_l)
            out_l[i] = inst->synth->output[0][inst->ringPos];
        if (out_r)
            out_r[i] = inst->synth->output[1][inst->ringPos];
        ++inst->ringPos;
    }
}

TEKNO_SURGE_API int tekno_surge_param_count(TeknoSurgeInstance* inst)
{
    if (!inst || !inst->synth)
        return 0;
    return static_cast<int>(inst->synth->storage.getPatch().param_ptr.size());
}

TEKNO_SURGE_API const char* tekno_surge_param_name(TeknoSurgeInstance* inst, int param_index)
{
    if (!inst || !inst->synth)
        return "";
    const auto& params = inst->synth->storage.getPatch().param_ptr;
    if (param_index < 0 || param_index >= static_cast<int>(params.size()))
        return "";
    const auto* param = params[static_cast<size_t>(param_index)];
    if (!param)
        return "";
    inst->tmpStr = param->get_full_name();
    return inst->tmpStr.c_str();
}

TEKNO_SURGE_API int tekno_surge_param_index(TeknoSurgeInstance* inst, const char* full_name)
{
    if (!inst || !inst->synth || !full_name)
        return -1;
    const auto& params = inst->synth->storage.getPatch().param_ptr;
    for (int i = 0; i < static_cast<int>(params.size()); ++i)
    {
        const auto* param = params[static_cast<size_t>(i)];
        if (param && std::string(param->get_full_name()) == full_name)
            return i;
    }
    return -1;
}

TEKNO_SURGE_API void tekno_surge_set_param01(TeknoSurgeInstance* inst, int param_index, float value01)
{
    if (!inst || !inst->synth)
        return;
    const auto& params = inst->synth->storage.getPatch().param_ptr;
    if (param_index < 0 || param_index >= static_cast<int>(params.size()))
        return;
    const auto* param = params[static_cast<size_t>(param_index)];
    if (!param)
        return;
    auto id = inst->synth->idForParameter(param);
    inst->synth->setParameter01(id, value01, false, false);
}

TEKNO_SURGE_API float tekno_surge_get_param01(TeknoSurgeInstance* inst, int param_index)
{
    if (!inst || !inst->synth)
        return 0.0f;
    const auto& params = inst->synth->storage.getPatch().param_ptr;
    if (param_index < 0 || param_index >= static_cast<int>(params.size()))
        return 0.0f;
    const auto* param = params[static_cast<size_t>(param_index)];
    if (!param)
        return 0.0f;
    auto id = inst->synth->idForParameter(param);
    return inst->synth->getParameter01(id);
}

} // extern "C"

#include "SurgeSynthesizer.h"
#include <emscripten.h>
#include <memory>
#include <string>
#include <vector>

struct Proxy : SurgeSynthesizer::PluginLayer
{
    void surgeParameterUpdated(const SurgeSynthesizer::ID &id, float d) override {}
    void surgeMacroUpdated(long macroNum, float d) override {}
};

static Proxy proxy;
static std::unique_ptr<SurgeSynthesizer> synth;
static std::string tmpStr;

extern "C"
{
EMSCRIPTEN_KEEPALIVE int surge_init(int sr)
{
    synth.reset(new SurgeSynthesizer(&proxy, "/data"));
    synth->setSamplerate(sr);
    synth->time_data.tempo = 120;
    synth->time_data.ppqPos = 0;
    return (int)synth->storage.patch_list.size();
}
EMSCRIPTEN_KEEPALIVE int surge_patch_count() { return (int)synth->storage.patch_list.size(); }
EMSCRIPTEN_KEEPALIVE const char *surge_patch_name(int i)
{
    auto &p = synth->storage.patch_list[i];
    tmpStr = synth->storage.patch_category[p.category].name + " / " + p.name;
    return tmpStr.c_str();
}
EMSCRIPTEN_KEEPALIVE void surge_load_patch(int i) { synth->loadPatch(i); }
EMSCRIPTEN_KEEPALIVE void surge_note_on(int key, int vel) { synth->playNote(0, key, vel, 0); }
EMSCRIPTEN_KEEPALIVE void surge_note_off(int key) { synth->releaseNote(0, key, 0); }
EMSCRIPTEN_KEEPALIVE void surge_all_off() { synth->allNotesOff(); }
EMSCRIPTEN_KEEPALIVE float *surge_alloc(int n) { return (float *)malloc(n * sizeof(float)); }
EMSCRIPTEN_KEEPALIVE int surge_block() { return BLOCK_SIZE; }

static std::vector<float> ring[2];
static size_t ringPos = BLOCK_SIZE; // force first process
EMSCRIPTEN_KEEPALIVE void surge_render(float *l, float *r, int n)
{
    for (int i = 0; i < n; ++i)
    {
        if (ringPos >= BLOCK_SIZE)
        {
            synth->process();
            ringPos = 0;
        }
        l[i] = synth->output[0][ringPos];
        r[i] = synth->output[1][ringPos];
        ++ringPos;
    }
}

// Generic parameter access (scene A) by name, 0..1
static long findParam(const char *name)
{
    auto &patch = synth->storage.getPatch();
    for (int i = 0; i < (int)patch.param_ptr.size(); ++i)
        if (std::string(patch.param_ptr[i]->get_full_name()) == name)
            return i;
    return -1;
}
EMSCRIPTEN_KEEPALIVE int surge_param_index(const char *name) { return (int)findParam(name); }
EMSCRIPTEN_KEEPALIVE void surge_set_param01(int idx, float v)
{
    auto id = synth->idForParameter(synth->storage.getPatch().param_ptr[idx]);
    synth->setParameter01(id, v, false, false);
}
EMSCRIPTEN_KEEPALIVE float surge_get_param01(int idx)
{
    return synth->getParameter01(synth->idForParameter(synth->storage.getPatch().param_ptr[idx]));
}
EMSCRIPTEN_KEEPALIVE int surge_param_count() { return (int)synth->storage.getPatch().param_ptr.size(); }
EMSCRIPTEN_KEEPALIVE const char *surge_param_name(int i)
{
    tmpStr = synth->storage.getPatch().param_ptr[i]->get_full_name();
    return tmpStr.c_str();
}
}

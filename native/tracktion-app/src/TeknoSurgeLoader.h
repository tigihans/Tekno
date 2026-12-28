#pragma once

#include "tekno_surge_c_api.h"
#include <juce_core/juce_core.h>

#include <dlfcn.h>
#include <array>
#include <string>
#include <vector>

namespace tekno {

inline constexpr const char* kSurgeKnobNames[14] = {
    "Filter 1 Cutoff",
    "Filter 1 Resonance",
    "Filter 1 FEG Mod Amount",
    "Amp EG Attack",
    "Amp EG Decay",
    "Amp EG Sustain",
    "Amp EG Release",
    "Filter EG Attack",
    "Filter EG Decay",
    "Filter EG Sustain",
    "Filter EG Release",
    "Osc 1 Shape",
    "Osc 1 Unison Detune",
    "Osc 1 Sub Mix",
};

struct SurgeApi {
    void* handle = nullptr;
    std::string loadedPath;
    std::string dataDir;

    TeknoSurgeInstance* (*create)(int, const char*) = nullptr;
    void (*destroy)(TeknoSurgeInstance*) = nullptr;
    int (*patchCount)(TeknoSurgeInstance*) = nullptr;
    const char* (*patchName)(TeknoSurgeInstance*, int) = nullptr;
    void (*loadPatch)(TeknoSurgeInstance*, int) = nullptr;
    void (*noteOn)(TeknoSurgeInstance*, int, int) = nullptr;
    void (*noteOff)(TeknoSurgeInstance*, int) = nullptr;
    void (*allOff)(TeknoSurgeInstance*) = nullptr;
    void (*setTempo)(TeknoSurgeInstance*, double) = nullptr;
    void (*render)(TeknoSurgeInstance*, float*, float*, int) = nullptr;
    int (*paramCount)(TeknoSurgeInstance*) = nullptr;
    const char* (*paramName)(TeknoSurgeInstance*, int) = nullptr;
    int (*paramIndex)(TeknoSurgeInstance*, const char*) = nullptr;
    void (*setParam01)(TeknoSurgeInstance*, int, float) = nullptr;
    float (*getParam01)(TeknoSurgeInstance*, int) = nullptr;

    bool isLoaded() const noexcept { return handle != nullptr && create != nullptr && render != nullptr; }

    static std::string findDataDir() {
        auto exeDir = juce::File::getSpecialLocation(juce::File::currentExecutableFile).getParentDirectory();
        auto bundled = exeDir.getSiblingFile("Resources").getChildFile("surge-data");
        if (bundled.isDirectory()) return bundled.getFullPathName().toStdString();
        juce::File fallback("/Users/johannesweisstanner/tekno-build/data");
        if (fallback.isDirectory()) return fallback.getFullPathName().toStdString();
        return {};
    }

    bool loadIfNeeded() {
        if (isLoaded()) return true;

        auto exeDir = juce::File::getSpecialLocation(juce::File::currentExecutableFile).getParentDirectory();
        std::vector<std::string> candidates = {
            exeDir.getSiblingFile("Frameworks").getChildFile("libtekno_surge.dylib").getFullPathName().toStdString(),
            "/Users/johannesweisstanner/tekno-tracktion-build/lib/libtekno_surge.dylib",
        };

        for (const auto& path : candidates) {
            if (!juce::File(path).existsAsFile()) continue;
            void* h = dlopen(path.c_str(), RTLD_LAZY | RTLD_LOCAL);
            if (!h) continue;

            auto loadSym = [h](const char* name) -> void* { return dlsym(h, name); };
            create = reinterpret_cast<decltype(create)>(loadSym("tekno_surge_create"));
            destroy = reinterpret_cast<decltype(destroy)>(loadSym("tekno_surge_destroy"));
            patchCount = reinterpret_cast<decltype(patchCount)>(loadSym("tekno_surge_patch_count"));
            patchName = reinterpret_cast<decltype(patchName)>(loadSym("tekno_surge_patch_name"));
            loadPatch = reinterpret_cast<decltype(loadPatch)>(loadSym("tekno_surge_load_patch"));
            noteOn = reinterpret_cast<decltype(noteOn)>(loadSym("tekno_surge_note_on"));
            noteOff = reinterpret_cast<decltype(noteOff)>(loadSym("tekno_surge_note_off"));
            allOff = reinterpret_cast<decltype(allOff)>(loadSym("tekno_surge_all_off"));
            setTempo = reinterpret_cast<decltype(setTempo)>(loadSym("tekno_surge_set_tempo"));
            render = reinterpret_cast<decltype(render)>(loadSym("tekno_surge_render"));
            paramCount = reinterpret_cast<decltype(paramCount)>(loadSym("tekno_surge_param_count"));
            paramName = reinterpret_cast<decltype(paramName)>(loadSym("tekno_surge_param_name"));
            paramIndex = reinterpret_cast<decltype(paramIndex)>(loadSym("tekno_surge_param_index"));
            setParam01 = reinterpret_cast<decltype(setParam01)>(loadSym("tekno_surge_set_param01"));
            getParam01 = reinterpret_cast<decltype(getParam01)>(loadSym("tekno_surge_get_param01"));

            if (create && destroy && patchCount && patchName && loadPatch && noteOn && noteOff && allOff && render && paramIndex && setParam01 && getParam01) {
                handle = h;
                loadedPath = path;
                dataDir = findDataDir();
                return true;
            }
            dlclose(h);
            handle = nullptr;
        }
        return false;
    }

    void unload() {
        if (handle) {
            dlclose(handle);
            handle = nullptr;
        }
    }
};

} // namespace tekno

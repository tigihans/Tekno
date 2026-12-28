#pragma once

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
  #define TEKNO_SURGE_API __declspec(dllexport)
#else
  #define TEKNO_SURGE_API __attribute__((visibility("default")))
#endif

typedef struct TeknoSurgeInstance TeknoSurgeInstance;

TEKNO_SURGE_API TeknoSurgeInstance* tekno_surge_create(int sample_rate, const char* data_dir);
TEKNO_SURGE_API void tekno_surge_destroy(TeknoSurgeInstance* inst);

TEKNO_SURGE_API int tekno_surge_patch_count(TeknoSurgeInstance* inst);
TEKNO_SURGE_API const char* tekno_surge_patch_name(TeknoSurgeInstance* inst, int patch_index);
TEKNO_SURGE_API void tekno_surge_load_patch(TeknoSurgeInstance* inst, int patch_index);

TEKNO_SURGE_API void tekno_surge_note_on(TeknoSurgeInstance* inst, int key, int velocity);
TEKNO_SURGE_API void tekno_surge_note_off(TeknoSurgeInstance* inst, int key);
TEKNO_SURGE_API void tekno_surge_all_off(TeknoSurgeInstance* inst);

TEKNO_SURGE_API void tekno_surge_set_tempo(TeknoSurgeInstance* inst, double bpm);
TEKNO_SURGE_API void tekno_surge_render(TeknoSurgeInstance* inst, float* out_l, float* out_r, int num_frames);

TEKNO_SURGE_API int tekno_surge_param_count(TeknoSurgeInstance* inst);
TEKNO_SURGE_API const char* tekno_surge_param_name(TeknoSurgeInstance* inst, int param_index);
TEKNO_SURGE_API int tekno_surge_param_index(TeknoSurgeInstance* inst, const char* full_name);
TEKNO_SURGE_API void tekno_surge_set_param01(TeknoSurgeInstance* inst, int param_index, float value01);
TEKNO_SURGE_API float tekno_surge_get_param01(TeknoSurgeInstance* inst, int param_index);

#ifdef __cplusplus
}
#endif

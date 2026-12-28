cmake_minimum_required(VERSION 3.22)

if(APPLE AND NOT CMAKE_OSX_DEPLOYMENT_TARGET)
  set(CMAKE_OSX_DEPLOYMENT_TARGET "10.15" CACHE STRING "Minimum macOS version")
endif()

project(tekno_surge VERSION 1.4.0 LANGUAGES C CXX OBJC OBJCXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE "Release" CACHE STRING "" FORCE)
endif()

set(SURGE_SOURCE_ROOT "/Users/johannesweisstanner/tekno-build/surge" CACHE PATH "Path to Surge source tree")

set(SURGE_SKIP_JUCE_FOR_RACK ON CACHE BOOL "" FORCE)
set(SURGE_BUILD_XT OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_FX OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_TESTRUNNER OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_CLAP OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_LV2 OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_PYTHON_BINDINGS OFF CACHE BOOL "" FORCE)
set(SURGE_BUILD_RS OFF CACHE BOOL "" FORCE)
set(ENABLE_LTO OFF CACHE BOOL "" FORCE)
set(SURGE_SKIP_WERROR ON CACHE BOOL "" FORCE)

# Surge's src/common/CMakeLists.txt uses ${CMAKE_SOURCE_DIR}/libs/r8brain-free-src
# instead of ${SURGE_SOURCE_DIR}/libs/r8brain-free-src, which breaks when Surge
# is included via add_subdirectory(). Rewrite only that path without touching Surge.
set(_TEKNO_WRONG_R8B_DIR "${CMAKE_SOURCE_DIR}/libs/r8brain-free-src")
set(_TEKNO_REAL_R8B_DIR "${SURGE_SOURCE_ROOT}/libs/r8brain-free-src")
function(target_sources)
  string(FIND "${ARGN}" "${_TEKNO_WRONG_R8B_DIR}" _idx)
  if(_idx EQUAL -1)
    _target_sources(${ARGN})
  else()
    string(REPLACE "${_TEKNO_WRONG_R8B_DIR}" "${_TEKNO_REAL_R8B_DIR}" _rewritten "${ARGN}")
    _target_sources(${_rewritten})
  endif()
endfunction()
function(target_include_directories)
  string(FIND "${ARGN}" "${_TEKNO_WRONG_R8B_DIR}" _idx)
  if(_idx EQUAL -1)
    _target_include_directories(${ARGN})
  else()
    string(REPLACE "${_TEKNO_WRONG_R8B_DIR}" "${_TEKNO_REAL_R8B_DIR}" _rewritten "${ARGN}")
    _target_include_directories(${_rewritten})
  endif()
endfunction()

add_subdirectory("${SURGE_SOURCE_ROOT}" "${CMAKE_BINARY_DIR}/surge" EXCLUDE_FROM_ALL)

add_library(tekno_surge SHARED
  "${CMAKE_CURRENT_SOURCE_DIR}/tekno_surge_c_api.cpp"
)

target_include_directories(tekno_surge PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/../include"
)

target_link_libraries(tekno_surge PRIVATE
  surge::surge-common
)

target_compile_options(tekno_surge PRIVATE
  -fno-char8_t
  -fvisibility=hidden
  -fvisibility-inlines-hidden
)

set_target_properties(tekno_surge PROPERTIES
  CXX_STANDARD 20
  CXX_STANDARD_REQUIRED ON
  CXX_EXTENSIONS OFF
  CXX_VISIBILITY_PRESET hidden
  VISIBILITY_INLINES_HIDDEN ON
  POSITION_INDEPENDENT_CODE ON
  BUILD_WITH_INSTALL_RPATH TRUE
  INSTALL_NAME_DIR "@rpath"
  OUTPUT_NAME "tekno_surge"
)

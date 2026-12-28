cmake_minimum_required(VERSION 3.20)
project(TEknoSequencer LANGUAGES C CXX OBJCXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_OBJCXX_STANDARD 20)
set(CMAKE_OBJCXX_STANDARD_REQUIRED ON)
set(CMAKE_OSX_DEPLOYMENT_TARGET "14.0" CACHE STRING "macOS deployment target")

# Disable Tracktion Engine examples & tests
set(TE_ADD_EXAMPLES OFF CACHE BOOL "" FORCE)

add_subdirectory(
    "/Users/johannesweisstanner/tekno-tracktion-build/tracktion_engine"
    "${CMAKE_BINARY_DIR}/tracktion_engine"
    EXCLUDE_FROM_ALL
)

add_executable(TEknoSequencer MACOSX_BUNDLE
    src/TEknoApp.mm
    src/TeknoDsp.cpp
    src/TeknoEngineHost.cpp
)

set_target_properties(TEknoSequencer PROPERTIES
    MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist"
    OUTPUT_NAME "TEknoSequencer"
)

set_source_files_properties(src/TEknoApp.mm PROPERTIES
    COMPILE_OPTIONS "-fobjc-arc"
)

target_compile_options(TEknoSequencer PRIVATE
    -Wall
    -Wno-unused-parameter
    -Wno-deprecated-declarations
)

target_include_directories(TEknoSequencer PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
    "${CMAKE_CURRENT_SOURCE_DIR}/src"
)

target_compile_definitions(TEknoSequencer PRIVATE
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_MODAL_LOOPS_PERMITTED=1
    JUCE_VST3_CAN_REPLACE_VST2=0
    JUCE_DISPLAY_SPLASH_SCREEN=0
    JUCE_REPORT_APP_USAGE=0
    JUCE_STRICT_REFCOUNTEDPOINTER=1
    JUCE_PLUGINHOST_VST3=0
    JUCE_PLUGINHOST_AU=0
    JUCE_USE_MP3AUDIOFORMAT=0
)

target_link_libraries(TEknoSequencer PRIVATE
    tracktion::tracktion_engine
    tracktion::tracktion_graph
    tracktion::tracktion_core
    juce::juce_dsp
    juce::juce_audio_utils
    juce::juce_audio_devices
    juce::juce_audio_formats
    "-framework Cocoa"
    "-framework WebKit"
    "-framework CoreAudio"
    "-framework CoreMIDI"
    "-framework AudioToolbox"
    "-framework AVFoundation"
)

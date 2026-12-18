cmake_minimum_required(VERSION 3.21)
project(melo VERSION 0.5.1 LANGUAGES C CXX)

set(MELO_PRERELEASE "$ENV{MELO_PRERELEASE}" CACHE STRING "pre-release label; empty for a release")
if(MELO_PRERELEASE)
    if(NOT MELO_PRERELEASE MATCHES "^[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*$")
        message(FATAL_ERROR "MELO_PRERELEASE must be semver identifiers, got '${MELO_PRERELEASE}'")
    endif()
    if(PROJECT_VERSION_MAJOR EQUAL 0)
        math(EXPR _next "${PROJECT_VERSION_MINOR} + 1")
        set(MELO_VERSION_STRING "0.${_next}.0-${MELO_PRERELEASE}")
    else()
        math(EXPR _next "${PROJECT_VERSION_MAJOR} + 1")
        set(MELO_VERSION_STRING "${_next}.0.0-${MELO_PRERELEASE}")
    endif()
else()
    set(MELO_VERSION_STRING "${PROJECT_VERSION}")
endif()
option(MELO_PREVIEW_CONFIG "a pre-release uses melo-preview's folders and names" ON)
if(MELO_PRERELEASE AND MELO_PREVIEW_CONFIG)
    set(MELO_PREVIEW_EDITION ON)
    message(STATUS "melo: preview edition (~/.config/melo-preview)")
else()
    set(MELO_PREVIEW_EDITION OFF)
endif()
if(DEFINED ENV{SOURCE_DATE_EPOCH})
    set(MELO_BUILD_EPOCH "$ENV{SOURCE_DATE_EPOCH}")
else()
    find_package(Git QUIET)
    if(GIT_FOUND)
        execute_process(COMMAND "${GIT_EXECUTABLE}" log -1 --format=%ct
                        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
                        OUTPUT_VARIABLE MELO_BUILD_EPOCH OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
    endif()
    if(NOT MELO_BUILD_EPOCH MATCHES "^[0-9]+$")
        string(TIMESTAMP MELO_BUILD_EPOCH "%s" UTC)
    endif()
endif()
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/melo-version.txt" CONTENT "${MELO_VERSION_STRING}\n")
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/generated/MeloBuild.h"
     CONTENT "#pragma once\n#define MELO_BUILD_EPOCH ${MELO_BUILD_EPOCH}LL\n")
message(STATUS "melo: version ${MELO_VERSION_STRING}")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT MSVC)
  add_compile_options(-Wall -Wextra)
endif()
if(MSVC)
  add_compile_options(/utf-8)
  add_compile_definitions(_USE_MATH_DEFINES NOMINMAX)
endif()

find_package(Qt6 6.5 REQUIRED COMPONENTS Core Gui Quick OpenGL Network)
if(UNIX AND NOT APPLE)
    find_package(Qt6 REQUIRED COMPONENTS DBus)
    set(MELO_DBUS_LIB Qt6::DBus)
else()
    set(MELO_DBUS_LIB "")
endif()
find_package(Qt6 COMPONENTS QuickPrivate QUIET)
if(NOT TARGET Qt6::QuickPrivate)
    message(WARNING "Qt6::QuickPrivate not found -- building without the "
                    "child-window stacking fix; scrolling will be slower. "
                    "Install the Qt Quick private headers to enable it.")
endif()
find_package(Qt6 COMPONENTS QmlPrivate QUIET)
if(NOT TARGET Qt6::QmlPrivate AND MELO_STATIC_QT)
    message(FATAL_ERROR "Qt6::QmlPrivate not found: a release build needs the plugin call guard "
                        "(PluginJsGuard.h). Install the Qt QML private headers.")
elseif(NOT TARGET Qt6::QmlPrivate)
    message(WARNING "Qt6::QmlPrivate not found -- building without the plugin "
                    "call guard; UI plugins can reach melo's sidecar calls. "
                    "Install the Qt QML private headers to enable it.")
endif()
find_package(Qt6 COMPONENTS GuiPrivate QUIET)
set(MELO_GUI_PRIVATE_USABLE OFF)
if(TARGET Qt6::GuiPrivate)
    set(MELO_GUI_PRIVATE_USABLE ON)
    get_target_property(_melo_qtgp_inc Qt6::GuiPrivate INTERFACE_INCLUDE_DIRECTORIES)
    foreach(_melo_d IN LISTS _melo_qtgp_inc)
        if(NOT _melo_d MATCHES "\\$<" AND NOT EXISTS "${_melo_d}")
            set(MELO_GUI_PRIVATE_USABLE OFF)
            message(STATUS "melo: Qt6::GuiPrivate is declared but ${_melo_d} is missing "
                           "— install the Qt 6 private headers (Debian/Ubuntu: "
                           "qt6-base-private-dev, Fedora: qt6-qtbase-private-devel) "
                           "for native blur and GPU video planes; falling back")
        endif()
    endforeach()
endif()
find_package(Qt6 COMPONENTS CorePrivate QUIET)
set(MELO_SIGNAL_SPY OFF)
if(TARGET Qt6::CorePrivate AND EXISTS
        "${QT6_INSTALL_PREFIX}/${QT6_INSTALL_HEADERS}/QtCore/${Qt6Core_VERSION}/QtCore/private/qobject_p.h")
    set(MELO_SIGNAL_SPY ON)
endif()
message(STATUS "melo: drag outcome watcher ${MELO_SIGNAL_SPY}")
find_package(ZLIB REQUIRED)
qt_standard_project_setup()

if(UNIX AND NOT APPLE)
    find_package(PkgConfig REQUIRED)

    set(PM4_PREFIX "${CMAKE_CURRENT_SOURCE_DIR}/vendor/projectm4")
    if(NOT EXISTS "${PM4_PREFIX}/lib64/pkgconfig/projectM-4.pc"
       AND NOT EXISTS "${PM4_PREFIX}/lib/pkgconfig/projectM-4.pc")
        message(STATUS "melo: building the vendored projectM 4 (first configure only)")
        execute_process(COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/scripts/setup-vendor.sh"
                        WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
                        RESULT_VARIABLE MELO_VENDOR_RC)
        if(NOT MELO_VENDOR_RC EQUAL 0)
            message(FATAL_ERROR "scripts/setup-vendor.sh failed (exit ${MELO_VENDOR_RC})")
        endif()
    endif()
    if(EXISTS "${PM4_PREFIX}/lib64/pkgconfig/projectM-4.pc")
        set(PM4_LIBDIR "${PM4_PREFIX}/lib64")
    elseif(EXISTS "${PM4_PREFIX}/lib/pkgconfig/projectM-4.pc")
        set(PM4_LIBDIR "${PM4_PREFIX}/lib")
    else()
        message(FATAL_ERROR "vendored projectM not found — run scripts/setup-vendor.sh first")
    endif()
    set(ENV{PKG_CONFIG_PATH} "${PM4_LIBDIR}/pkgconfig:$ENV{PKG_CONFIG_PATH}")
    pkg_check_modules(PROJECTM REQUIRED IMPORTED_TARGET projectM-4 projectM-4-playlist)
    list(APPEND CMAKE_BUILD_RPATH "${PM4_LIBDIR}")
    set(MELO_PM_STATIC OFF)
    if(EXISTS "${PM4_LIBDIR}/libprojectM-4.a")
        set(MELO_PM_STATIC ON)
        message(STATUS "melo: projectM STATIC (${PM4_LIBDIR})")
    endif()

    pkg_check_modules(GST REQUIRED IMPORTED_TARGET
        gstreamer-1.0 gstreamer-app-1.0 gstreamer-audio-1.0 gstreamer-controller-1.0 gstreamer-video-1.0)
    set(MELO_GST_LIB PkgConfig::GST)

    pkg_check_modules(PIPEWIRE libpipewire-0.3)
    if(PIPEWIRE_FOUND)
        add_library(melo_pwvolume STATIC src/audio/PipeWireVolume.cpp src/audio/PipeWireVolume.h)
        set_target_properties(melo_pwvolume PROPERTIES AUTOMOC ON POSITION_INDEPENDENT_CODE ON)
        target_include_directories(melo_pwvolume PUBLIC ${PIPEWIRE_INCLUDE_DIRS})
        target_compile_definitions(melo_pwvolume PUBLIC MELO_PIPEWIRE_VOLUME)
        target_link_libraries(melo_pwvolume PUBLIC Qt6::Core ${CMAKE_DL_LIBS})
        list(APPEND MELO_GST_LIB melo_pwvolume)
    endif()
    message(STATUS "melo: PipeWire volume fades ${PIPEWIRE_FOUND}")

    if(MELO_GUI_PRIVATE_USABLE)
        set(MELO_NATIVE_BLUR ON)
        pkg_check_modules(WAYLAND_CLIENT REQUIRED IMPORTED_TARGET wayland-client)
        find_program(WAYLAND_SCANNER wayland-scanner REQUIRED)
        set(MELO_WL_GEN ${CMAKE_CURRENT_BINARY_DIR}/wl-protocols)
        file(MAKE_DIRECTORY ${MELO_WL_GEN})
        foreach(proto ext-background-effect-v1 blur contrast)
            add_custom_command(
                OUTPUT ${MELO_WL_GEN}/${proto}-client-protocol.h
                       ${MELO_WL_GEN}/${proto}-protocol.c
                COMMAND ${WAYLAND_SCANNER} client-header
                        ${CMAKE_CURRENT_SOURCE_DIR}/protocols/${proto}.xml
                        ${MELO_WL_GEN}/${proto}-client-protocol.h
                COMMAND ${WAYLAND_SCANNER} private-code
                        ${CMAKE_CURRENT_SOURCE_DIR}/protocols/${proto}.xml
                        ${MELO_WL_GEN}/${proto}-protocol.c
                DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/protocols/${proto}.xml)
            list(APPEND MELO_WL_SOURCES ${MELO_WL_GEN}/${proto}-protocol.c)
        endforeach()
        add_custom_command(
            OUTPUT ${MELO_WL_GEN}/xdg-shell-client-protocol.h
            COMMAND ${WAYLAND_SCANNER} client-header
                    ${CMAKE_CURRENT_SOURCE_DIR}/protocols/xdg-shell.xml
                    ${MELO_WL_GEN}/xdg-shell-client-protocol.h
            DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/protocols/xdg-shell.xml)
        list(APPEND MELO_WL_SOURCES ${MELO_WL_GEN}/xdg-shell-client-protocol.h)
        message(STATUS "melo: glass blur NATIVE (ext-background-effect, KWin blur/contrast)")
    else()
        message(STATUS "melo: QtGui private headers missing — trying KF6 blur fallback")
    endif()

    pkg_check_modules(XCB IMPORTED_TARGET xcb xcb-shape xcb-present xcb-sync)
    if(XCB_FOUND)
        set(MELO_X11 ON)
        message(STATUS "melo: X11 blur and input shapes via xcb")
    else()
        message(STATUS "melo: no xcb/xcb-shape headers — no glass blur on X11 without KF6")
    endif()

    if(MELO_PM_STATIC)
        set(MELO_PM_LIBS PkgConfig::PROJECTM ${PROJECTM_STATIC_LDFLAGS})
    else()
        set(MELO_PM_LIBS PkgConfig::PROJECTM)
    endif()
    set(MELO_MEDIA_LIBS ${MELO_PM_LIBS} ${MELO_GST_LIB})
endif()

if(WIN32)
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(GST REQUIRED IMPORTED_TARGET
        gstreamer-1.0 gstreamer-app-1.0 gstreamer-audio-1.0 gstreamer-controller-1.0 gstreamer-pbutils-1.0 gstreamer-video-1.0)
    set(MELO_GST_LIB PkgConfig::GST)
    list(APPEND CMAKE_PREFIX_PATH "${CMAKE_CURRENT_SOURCE_DIR}/vendor/projectm4")
    find_package(projectM4 CONFIG REQUIRED)
    find_package(projectM4Playlist CONFIG REQUIRED)
    set(MELO_PM_LIBS libprojectM::projectM libprojectM::playlist)
    find_package(GLEW REQUIRED)
    if(TARGET GLEW::GLEW)
        list(APPEND MELO_PM_LIBS GLEW::GLEW)
    else()
        list(APPEND MELO_PM_LIBS GLEW::glew)
    endif()
    set(MELO_MEDIA_LIBS ${MELO_GST_LIB} ${MELO_PM_LIBS})
endif()

if(WIN32)
    set(MELO_WINDOWCTL src/core/WindowController_win.cpp src/core/AppIdentity_win.cpp)
else()
    set(MELO_WINDOWCTL src/core/WindowController_kwin.cpp)
endif()
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    set(MELO_RECLAIM src/core/MemoryReclaimer.cpp src/core/MemoryReclaimer.h src/core/CgroupReclaim.h)
endif()

file(STRINGS resources/autoeq/autoeq.tsv MELO_AUTOEQ_HEADER LIMIT_COUNT 1)
string(REGEX REPLACE "^# AutoEq " "" MELO_AUTOEQ_COMMIT "${MELO_AUTOEQ_HEADER}")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS resources/autoeq/autoeq.tsv)
set_source_files_properties(src/audio/AutoEqLibrary.cpp PROPERTIES
                            COMPILE_DEFINITIONS "MELO_AUTOEQ_COMMIT=\"${MELO_AUTOEQ_COMMIT}\"")
set(MELO_SOURCES
    src/main.cpp
    src/core/ConfigImport.cpp
    src/core/PreviewImport.cpp
    src/audio/AudioDevices.cpp
    src/audio/AudioEngine.cpp
    src/audio/ParametricStage.cpp
    src/audio/Crossfeed.cpp
    src/audio/GstCheck.cpp
    src/audio/SourceDeck.cpp
    src/audio/LoudnessMeter.cpp
    src/audio/StartupSound.cpp
    src/audio/VideoDeck.cpp
    src/vis/ProjectMWrapper.cpp
    src/vis/VisualizerItem.cpp
    src/vis/OffscreenVisualizer.cpp
    src/vis/VideoSurface.cpp
    src/vis/SpectrumSource.cpp
    src/vis/BackgroundItem.cpp
    src/vis/ParticlesItem.cpp
    src/ui/BlendItem.cpp
    src/ui/WindowShapeItem.cpp
    src/ui/QuietTexture.cpp
    src/ui/DepthPlane.cpp
    src/media/ThumbImageProvider.cpp
    src/media/PictureSigner.cpp
    src/media/MediaFilter.cpp
    src/media/ThumbImageProvider.h
    src/media/PictureSigner.h
    src/core/PlaybackCoordinator.cpp
    src/core/AudioSettings.cpp
    src/audio/AvSync.cpp
    src/audio/ParametricEq.cpp
    src/audio/AutoEqLibrary.cpp
    src/audio/AutoEqList.cpp
    src/core/SettingsStore.cpp
    src/core/NetProxy.cpp src/core/NetProxy.h
    src/core/Keyring.cpp
    src/core/PluginSecrets.cpp
    src/core/LogFile.cpp
    src/core/ThemeStore.cpp
    src/core/ThemeAssets.cpp src/core/PictureBake.cpp
    src/core/ThemeAssets.h
    src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
    src/core/LibraryStore.cpp
    src/core/BackgroundJobs.cpp
    src/core/HistoryStore.cpp
    src/core/SubscriptionStore.cpp
    src/core/SubscriptionReader.cpp
    src/core/JsonRowModel.h
    src/core/UiActivity.cpp
    src/core/DragOutcome.cpp
    src/core/PickBridge.cpp
    src/core/PreviewStore.cpp
    src/core/PreviewBaker.cpp
    src/core/AnimatedImages.cpp
    src/core/AnimationClock.cpp
    src/core/Apng.cpp
    ${MELO_WINDOWCTL}
    ${MELO_RECLAIM}
    src/core/WindowController.h
    src/core/PinMode.h
    src/core/Track.h
    src/core/PlayerState.h
    src/core/SignalPathRows.h
    src/core/QueueModel.h
    src/core/SuggestionsModel.h
    src/rpc/SidecarProcess.cpp
    src/rpc/NodeBootstrap.cpp
    src/rpc/NodeBootstrap.h
    src/rpc/RpcClient.cpp
    src/rpc/SidecarService.cpp
    src/rpc/NetworkMetered.cpp
    src/rpc/NetworkMetered.h
    src/plugins/CommandMap.cpp
    src/plugins/CommandMap.h
    src/plugins/InterceptMap.cpp
    src/plugins/InterceptMap.h
    src/plugins/Occupancy.cpp
    src/plugins/Occupancy.h
    src/plugins/SlotMap.cpp
    src/plugins/SlotMap.h
    src/plugins/BarButtons.cpp
    src/plugins/BarButtons.h
    src/plugins/PluginFills.h
    src/plugins/MeloUi.cpp
    src/plugins/MeloUi.h
    src/plugins/MeloUiArchives.cpp
    src/plugins/MeloUiArchives.h
    src/plugins/MeloUiQueueView.cpp
    src/plugins/MeloUiQueueView.h
    src/plugins/PluginImportDir.h
    src/plugins/PluginUiHost.cpp
    src/plugins/PluginUiHost.h
    src/plugins/PluginUiHub.cpp
    src/plugins/PluginUiHub.h
    src/plugins/PluginWindowHost.cpp
    src/plugins/WindowShape.cpp
    src/plugins/PluginWindowHost.h
    src/plugins/PluginWindowsHub.cpp
    src/plugins/PluginWindowsHub.h
    src/plugins/ZipReader.cpp
    src/plugins/ZipReader.h
    src/plugins/ZipWriter.cpp
    src/plugins/ZipWriter.h
    src/plugins/PluginArchive.cpp
    src/plugins/PluginArchive.h
    src/plugins/PluginFiles.h
    src/plugins/SkinArchive.cpp
    src/plugins/SkinArchive.h
    src/plugins/SkinImageProvider.cpp
    src/plugins/SkinImageProvider.h
)
if(WIN32)
    qt_add_library(melo SHARED ${MELO_SOURCES})
    target_compile_definitions(melo PRIVATE MELO_APP_DLL)
    add_executable(melo_exe WIN32 src/exe_win.cpp resources/melo.rc resources/melo.manifest)
    set_target_properties(melo_exe PROPERTIES OUTPUT_NAME melo PDB_NAME melo_exe
                          MSVC_RUNTIME_LIBRARY MultiThreaded)
    add_dependencies(melo_exe melo)
    set(MELO_EXE_TARGET melo_exe)
    if(MSVC)
        foreach(t melo melo_exe)
            target_compile_options(${t} PRIVATE $<$<CONFIG:Release>:/Z7>)
            target_link_options(${t} PRIVATE $<$<CONFIG:Release>:/DEBUG /OPT:REF /OPT:ICF /INCREMENTAL:NO>)
        endforeach()
    endif()
else()
    qt_add_executable(melo ${MELO_SOURCES})
    set(MELO_EXE_TARGET melo)
endif()
if(NOT WIN32)
    target_sources(melo PRIVATE src/core/Zsync.cpp src/core/ZsyncJob.cpp src/core/AppImageUpdater.cpp src/core/UpdateRollback.cpp
                                src/core/DesktopEntry.cpp)
    qt_add_resources(melo "melo_desktop_entry" PREFIX "/melo/desktop" BASE resources
                     FILES resources/melo.desktop resources/melo.png)
endif()
qt_add_resources(melo "melo_sounds" PREFIX "/melo/sounds" BASE resources/sounds
                 FILES resources/sounds/startup.mp3)
qt_add_resources(melo "melo_autoeq" PREFIX "/melo/autoeq" BASE resources/autoeq
                 FILES resources/autoeq/autoeq.tsv)
if(WIN32)
    target_sources(melo PRIVATE src/core/PortalDialog.h src/core/PortalDialog_win.cpp src/core/PortalFilter.h src/core/PortalParent.h)
    target_sources(melo PRIVATE src/core/CrashLog_win.cpp src/core/CrashLog_win.h)
    target_sources(melo PRIVATE src/core/SmtcService_win.cpp src/core/SmtcService_win.h)
    target_sources(melo PRIVATE src/core/ReleaseCheck.cpp src/core/ReleaseCheck.h)
    target_sources(melo PRIVATE src/core/BrowserRegistry_win.cpp src/core/ProcessStarts_win.cpp)
    target_link_libraries(melo PRIVATE ole32 shell32 shlwapi runtimeobject winhttp)
else()
    target_sources(melo PRIVATE src/core/MprisService.cpp src/core/PortalDialog.cpp src/core/PortalParent.h)
endif()
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_sources(melo PRIVATE src/core/SecretServiceKeyring.cpp src/core/SecretServiceKeyring.h)
    target_compile_definitions(melo PRIVATE MELO_SECRET_SERVICE)
elseif(WIN32)
    target_link_libraries(melo PRIVATE advapi32)
endif()

target_include_directories(melo PRIVATE src/audio src/vis src/rpc src/core src/plugins src/ui src/media)
if(TARGET Qt6::QuickPrivate)
    target_compile_definitions(melo PRIVATE MELO_HAVE_QUICK_PRIVATE)
endif()
if(MELO_SIGNAL_SPY)
    target_link_libraries(melo PRIVATE Qt6::CorePrivate)
    target_compile_definitions(melo PRIVATE MELO_HAVE_SIGNAL_SPY)
endif()
add_library(melo_pluginguard STATIC src/plugins/PluginJsGuard.cpp src/plugins/PluginJsGuard.h)
target_link_libraries(melo_pluginguard PUBLIC Qt6::Qml)
if(TARGET Qt6::QmlPrivate)
    target_link_libraries(melo_pluginguard PRIVATE Qt6::QmlPrivate)
    target_compile_definitions(melo_pluginguard PUBLIC MELO_HAVE_QML_PRIVATE)
    message(STATUS "melo: plugin call guard ON")
endif()
target_link_libraries(melo PRIVATE melo_pluginguard)
if(UNIX AND NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets")
    message(STATUS "melo: fetching visualiser presets (first configure only)")
    execute_process(COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/scripts/fetch-presets.sh"
                    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
                    RESULT_VARIABLE MELO_PRESETS_RC)
    if(NOT MELO_PRESETS_RC EQUAL 0)
        message(WARNING "could not fetch presets (exit ${MELO_PRESETS_RC}); "
                        "the visualiser will be empty. Retry: scripts/fetch-presets.sh")
    endif()
endif()

if(WIN32)
    set(MELO_FFMPEG "${CMAKE_CURRENT_SOURCE_DIR}/vendor/ffmpeg/bin/ffmpeg.exe")
else()
    set(MELO_FFMPEG "${CMAKE_CURRENT_SOURCE_DIR}/vendor/ffmpeg/bin/ffmpeg")
endif()
if(UNIX AND NOT APPLE)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/scripts/build-ffmpeg.sh")
    message(STATUS "melo: checking the silence scan's ffmpeg")
    execute_process(COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/scripts/build-ffmpeg.sh"
                    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
                    OUTPUT_QUIET
                    RESULT_VARIABLE MELO_FFMPEG_RC)
    if(NOT MELO_FFMPEG_RC EQUAL 0 AND EXISTS "${MELO_FFMPEG}")
        message(WARNING "could not rebuild ffmpeg (exit ${MELO_FFMPEG_RC}); the older vendor/ffmpeg stays. "
                        "Retry: scripts/build-ffmpeg.sh")
    elseif(NOT MELO_FFMPEG_RC EQUAL 0)
        message(WARNING "could not build ffmpeg (exit ${MELO_FFMPEG_RC}); silence skipping "
                        "will need ffmpeg on PATH. Retry: scripts/build-ffmpeg.sh")
    endif()
endif()

if(WIN32)
    find_program(MELO_PNPM NAMES pnpm.cmd pnpm NAMES_PER_DIR)
else()
    find_program(MELO_PNPM NAMES pnpm pnpm.cmd)
endif()
if(NOT MELO_PNPM)
    message(FATAL_ERROR "pnpm not found. Install it: npm install -g pnpm")
endif()
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/src/dev/dev.cmake")
    set(MELO_SIDECAR_BUILD build:dev)
else()
    set(MELO_SIDECAR_BUILD build)
endif()
file(GLOB_RECURSE MELO_SIDECAR_SRC CONFIGURE_DEPENDS
     "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/src/*.ts")
list(FILTER MELO_SIDECAR_SRC EXCLUDE REGEX "\\.test\\.ts$")
file(GLOB MELO_BUNDLED_PLUGIN_SRC CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/plugins/soundcloud/*" "${CMAKE_CURRENT_SOURCE_DIR}/plugins/listenbrainz/*" "${CMAKE_CURRENT_SOURCE_DIR}/plugins/lastfm/*"
     "${CMAKE_CURRENT_SOURCE_DIR}/plugins/jellyfin/*" "${CMAKE_CURRENT_SOURCE_DIR}/plugins/plex/*"
     "${CMAKE_CURRENT_SOURCE_DIR}/plugins/opensubsonic/*")
list(APPEND MELO_BUNDLED_PLUGIN_SRC "${CMAKE_CURRENT_SOURCE_DIR}/scripts/plugin-kit/create-melo-plugin/template.mjs")
list(APPEND MELO_BUNDLED_PLUGIN_SRC "${CMAKE_CURRENT_SOURCE_DIR}/scripts/plugin-kit/plugin-test/src/index.ts"
     "${CMAKE_CURRENT_SOURCE_DIR}/scripts/plugin-kit/plugin-test/src/pack.ts")
set(MELO_SIDECAR_OUT
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-plugin-host.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-plugin-definition.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-plugin-markup.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-potoken.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-readings.cjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-kit.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/plugins/soundcloud/manifest.json")
add_custom_command(
    OUTPUT ${MELO_SIDECAR_OUT}
    COMMAND "${MELO_PNPM}" install --frozen-lockfile --config.confirmModulesPurge=false
    COMMAND "${CMAKE_COMMAND}" -E env "MELO_VERSION=${MELO_VERSION_STRING}" "${MELO_PNPM}" run ${MELO_SIDECAR_BUILD}
    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/sidecar"
    DEPENDS ${MELO_SIDECAR_SRC} ${MELO_BUNDLED_PLUGIN_SRC}
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/build.mjs"
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/package.json"
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/pnpm-lock.yaml"
            "${CMAKE_BINARY_DIR}/melo-version.txt"
    COMMENT "Building the sidecar"
    VERBATIM)
add_custom_target(melo_sidecar ALL DEPENDS ${MELO_SIDECAR_OUT})
add_dependencies(melo melo_sidecar)

if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64)$")
    add_executable(melo-plugin-box src/plugin-box/melo-plugin-box.c)
    target_compile_options(melo-plugin-box PRIVATE -Wall -Wextra)
    add_dependencies(melo melo-plugin-box)
    target_compile_definitions(melo PRIVATE MELO_DEV_PLUGIN_BOX="$<TARGET_FILE:melo-plugin-box>")
    install(TARGETS melo-plugin-box RUNTIME DESTINATION libexec/melo)
elseif(WIN32)
    add_executable(melo-plugin-box src/plugin-box/melo-plugin-box-win.c)
    target_compile_definitions(melo-plugin-box PRIVATE UNICODE _UNICODE)
    target_link_libraries(melo-plugin-box PRIVATE userenv advapi32 shell32 ole32 uuid)
    set_target_properties(melo-plugin-box PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded)
    add_dependencies(melo_exe melo-plugin-box)
    target_compile_definitions(melo PRIVATE MELO_DEV_PLUGIN_BOX="$<TARGET_FILE:melo-plugin-box>")
endif()

include(cmake/MeCab.cmake)
if(TARGET melo-mecab)
    add_dependencies(melo melo-mecab)
    if(WIN32)
        add_dependencies(melo_exe melo-mecab)
    endif()
    target_compile_definitions(melo PRIVATE
        MELO_DEV_READINGS="$<TARGET_FILE:melo-mecab>"
        MELO_DEV_READINGS_DIC="${MELO_READINGS_DIC}")
    install(TARGETS melo-mecab RUNTIME DESTINATION bin)
    install(DIRECTORY "${MELO_READINGS_DIC}/" DESTINATION share/melo/sidecar/readings/ja)
endif()

include(cmake/Smb2.cmake)
if(TARGET melo-smb)
    add_dependencies(melo melo-smb)
    target_compile_definitions(melo PRIVATE MELO_DEV_SMB="$<TARGET_FILE:melo-smb>")
    install(TARGETS melo-smb RUNTIME DESTINATION bin)
endif()

target_compile_definitions(melo PRIVATE
    USE_PROJECTM4
    MELO_DEV_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
    MELO_DEV_PRESET_DIR="${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets"
    MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
    MELO_DEV_FFMPEG="${MELO_FFMPEG}"
    MELO_VERSION="${MELO_VERSION_STRING}"
)
if(MELO_PREVIEW_EDITION)
    target_compile_definitions(melo PRIVATE MELO_PREVIEW_EDITION)
    if(TARGET melo-plugin-box)
        target_compile_definitions(melo-plugin-box PRIVATE MELO_PREVIEW_EDITION)
    endif()
endif()
target_include_directories(melo PRIVATE "${CMAKE_BINARY_DIR}/generated")

get_target_property(_melo_qmake Qt6::qmake IMPORTED_LOCATION)
execute_process(COMMAND ${_melo_qmake} -query QT_INSTALL_QML
                OUTPUT_VARIABLE MELO_QT_QML_DIR
                RESULT_VARIABLE _melo_qmake_result
                ERROR_VARIABLE _melo_qmake_stderr
                OUTPUT_STRIP_TRAILING_WHITESPACE)
if(NOT _melo_qmake OR _melo_qmake MATCHES "NOTFOUND"
   OR NOT _melo_qmake_result EQUAL 0
   OR MELO_QT_QML_DIR STREQUAL ""
   OR NOT IS_DIRECTORY "${MELO_QT_QML_DIR}")
    message(FATAL_ERROR
        "cannot locate the Qt QML module dir — the curated plugin import dir cannot be built.\n"
        "  qmake:  ${_melo_qmake}\n"
        "  query:  QT_INSTALL_QML -> '${MELO_QT_QML_DIR}' (exit ${_melo_qmake_result})\n"
        "  stderr: ${_melo_qmake_stderr}")
endif()
set(MELO_PLUGIN_IMPORT_DIR "${CMAKE_BINARY_DIR}/plugin-qml-imports")
add_custom_target(melo_plugin_imports ALL
    COMMAND ${CMAKE_COMMAND}
            -DQT_QML_DIR=${MELO_QT_QML_DIR}
            -DOUT_DIR=${MELO_PLUGIN_IMPORT_DIR}
            -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/GeneratePluginImports.cmake
    COMMENT "Generating curated QML import dir for plugin engines")
add_dependencies(melo melo_plugin_imports)
target_compile_definitions(melo PRIVATE
    MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}")
target_link_libraries(melo PRIVATE
    Qt6::Core Qt6::Gui Qt6::Quick Qt6::OpenGL ${MELO_DBUS_LIB} Qt6::Network
    $<$<TARGET_EXISTS:Qt6::QuickPrivate>:Qt6::QuickPrivate>
    ZLIB::ZLIB
    ${MELO_MEDIA_LIBS}
)
if(MELO_X11)
    target_sources(melo PRIVATE src/core/X11Effects.cpp)
    target_compile_definitions(melo PRIVATE MELO_X11)
    target_link_libraries(melo PRIVATE PkgConfig::XCB)
endif()
if(MELO_GUI_PRIVATE_USABLE AND Qt6_VERSION VERSION_GREATER_EQUAL 6.6)
    set(MELO_VIDEO_PLANES ON)
    message(STATUS "melo: video planes ON (GPU YUV)")
    target_sources(melo PRIVATE src/vis/VideoPlanes.cpp src/vis/VideoPlanes.h src/vis/VideoColorMatrix.h)
    target_compile_definitions(melo PRIVATE MELO_VIDEO_PLANES)
    target_link_libraries(melo PRIVATE Qt6::GuiPrivate)
else()
    message(STATUS "melo: video planes OFF (RGBA conversion)")
endif()
if(MELO_NATIVE_BLUR)
    target_sources(melo PRIVATE src/core/WaylandBlur.cpp ${MELO_WL_SOURCES})
    target_include_directories(melo PRIVATE ${MELO_WL_GEN})
    target_compile_definitions(melo PRIVATE MELO_NATIVE_BLUR)
    target_link_libraries(melo PRIVATE Qt6::GuiPrivate PkgConfig::WAYLAND_CLIENT)
elseif(UNIX AND NOT APPLE)
    find_package(KF6WindowSystem QUIET)
    if(KF6WindowSystem_FOUND)
        target_link_libraries(melo PRIVATE KF6::WindowSystem)
        target_compile_definitions(melo PRIVATE HAVE_KWINDOWSYSTEM)
        message(STATUS "melo: KWin blur-behind via KF6 fallback")
    else()
        message(STATUS "melo: glass blur DISABLED (no QtGui private headers, no KF6)")
    endif()
endif()

option(MELO_STATIC_QT "Building against a static Qt" OFF)
if(MELO_STATIC_QT)
    target_compile_definitions(melo PRIVATE MELO_QT_STATIC=1)
    qt_import_qml_plugins(melo PATH_TO_SCAN ${CMAKE_CURRENT_SOURCE_DIR}/src/qml)
    if(WIN32)
        set(_melo_static_plugins QWindowsIntegrationPlugin QOffscreenIntegrationPlugin
            QWebpPlugin QGifPlugin QJpegPlugin QSvgPlugin)
        find_package(Qt6 COMPONENTS Svg QUIET)
    else()
        set(_melo_static_plugins QWaylandIntegrationPlugin QWaylandEglPlatformIntegrationPlugin
            QWaylandEglClientBufferPlugin QWaylandBradientDecorationPlugin
            QOffscreenIntegrationPlugin QWebpPlugin)
        find_package(Qt6 COMPONENTS WaylandClient QUIET)
    endif()
    foreach(p ${_melo_static_plugins})
        if(TARGET Qt6::${p})
            qt_import_plugins(melo INCLUDE Qt6::${p})
        else()
            message(WARNING "melo: static platform plugin missing: ${p}")
        endif()
    endforeach()
    foreach(p QTiffPlugin QTgaPlugin QICNSPlugin QWbmpPlugin)
        if(TARGET Qt6::${p})
            qt_import_plugins(melo EXCLUDE Qt6::${p})
        endif()
    endforeach()
    if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" OR CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        target_compile_options(melo PRIVATE -ffunction-sections -fdata-sections)
        target_link_options(melo PRIVATE -Wl,--gc-sections)
    endif()
    include(CheckIPOSupported)
    check_ipo_supported(RESULT melo_ipo)
    if(melo_ipo AND NOT MSVC)
        set_property(TARGET melo PROPERTY INTERPROCEDURAL_OPTIMIZATION ON)
    endif()
endif()
if(WIN32)
    target_link_libraries(melo PRIVATE user32 dwmapi advapi32)
endif()

target_compile_definitions(melo PRIVATE
    MELO_FONT_DIR="${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts")
if(NOT WIN32)
    install(TARGETS melo RUNTIME DESTINATION libexec/melo)
endif()
if(EXISTS "${MELO_FFMPEG}")
    install(PROGRAMS "${MELO_FFMPEG}" DESTINATION libexec/melo)
    install(FILES "${CMAKE_CURRENT_SOURCE_DIR}/vendor/ffmpeg/COPYING.LGPLv2.1"
            DESTINATION share/melo RENAME ffmpeg-COPYING.LGPLv2.1 OPTIONAL)
endif()
if(UNIX AND NOT APPLE AND NOT MELO_PM_STATIC)
    install(DIRECTORY "${PM4_LIBDIR}/" DESTINATION libexec/melo
            FILES_MATCHING PATTERN "libprojectM-4*.so*")
endif()
install(DIRECTORY src/qml/ DESTINATION libexec/melo/melo-qml
        PATTERN "shaders/*.frag.in" EXCLUDE
        PATTERN "shaders/common.glsl" EXCLUDE
        PATTERN "shaders/build-shaders.sh" EXCLUDE)
install(DIRECTORY assets/fonts/ DESTINATION libexec/melo/fonts
        FILES_MATCHING PATTERN "*.otf" PATTERN "*.ttf" PATTERN "*.txt")
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets")
    install(DIRECTORY vendor/presets/ DESTINATION libexec/melo/presets
            FILES_MATCHING PATTERN "*.milk")
endif()
install(DIRECTORY sidecar/dist/ DESTINATION share/melo/sidecar)
install(FILES resources/melo.desktop DESTINATION share/applications)
install(FILES resources/melo-mime.xml DESTINATION share/mime/packages RENAME melo.xml)
install(FILES resources/melo.png DESTINATION share/icons/hicolor/512x512/apps)
install(FILES resources/melo.svg DESTINATION share/icons/hicolor/scalable/apps)
install(FILES resources/io.github.melo_foundation.melo.metainfo.xml DESTINATION share/metainfo)
install(FILES LICENSE THIRD-PARTY.md DESTINATION share/doc/melo)
install(DIRECTORY LICENSES/ DESTINATION share/doc/melo/LICENSES)
file(GENERATE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/melo-launcher"
     CONTENT "#!/bin/sh\nhere=$(cd \"$(dirname \"$(readlink -f \"$0\")\")\" && pwd)\nexec \"$here/../libexec/melo/melo\" \"$@\"\n")
install(PROGRAMS "${CMAKE_CURRENT_BINARY_DIR}/melo-launcher"
        DESTINATION bin RENAME melo)

find_program(MELO_QSB NAMES qsb qsb-qt6
             HINTS "${QT6_INSTALL_PREFIX}/bin" /usr/lib64/qt6/bin /usr/lib/qt6/bin)
if(NOT MELO_QSB)
    message(FATAL_ERROR "qsb (Qt Shader Tools) not found. Install qt6-qtshadertools-devel "
                        "(Fedora) or qt6-shadertools-dev (Debian, Ubuntu).")
endif()
set(MELO_QSB_CMD ${MELO_QSB})
set(MELO_QSB_HLSL --hlsl 50)
if(WIN32 AND MELO_QSB)
    set(_pf86 "ProgramFiles(x86)")
    file(GLOB _kits LIST_DIRECTORIES true "$ENV{${_pf86}}/Windows Kits/10/bin/10.*/x64")
    list(SORT _kits COMPARE NATURAL ORDER DESCENDING)
    find_program(MELO_FXC NAMES fxc HINTS "$ENV{WindowsSdkVerBinPath}x64" ${_kits})
    if(NOT MELO_FXC)
        message(FATAL_ERROR "fxc (Windows SDK) not found. Install the Windows SDK, or build from a "
                            "Developer PowerShell for VS.")
    endif()
    if(CMAKE_VERSION VERSION_LESS 3.25)
        message(FATAL_ERROR "Windows builds need CMake 3.25 or newer.")
    endif()
    get_filename_component(_fxcdir "${MELO_FXC}" DIRECTORY)
    file(TO_NATIVE_PATH "${_fxcdir}" _fxcdir)
    set(MELO_QSB_CMD ${CMAKE_COMMAND} -E env --modify "PATH=path_list_prepend:${_fxcdir}" ${MELO_QSB})
    list(APPEND MELO_QSB_HLSL -c)
endif()
if(MELO_QSB)
    set(MELO_SHADER_SRC ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/nowplaying/vinyl.frag)
    set(MELO_SHADER_QSB ${MELO_SHADER_SRC}.qsb)
    foreach(halo haloblur halocut halodilate styled imagefill edgex edgey stackblend bordermask coverbox bgover glyphtint textsheen shadow roundpicture)
        add_custom_command(
            OUTPUT ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/${halo}.frag.qsb
            COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                    -o ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/${halo}.frag.qsb
                    ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/${halo}.frag
            DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/${halo}.frag
            COMMENT "qsb ${halo}.frag")
        list(APPEND MELO_HALO_QSB ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/${halo}.frag.qsb)
    endforeach()
    add_custom_command(
        OUTPUT ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb
        COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12 -DDRIVE
                -o ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb
                ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagefill.frag
        DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagefill.frag
        COMMENT "qsb imagedrive.frag")
    list(APPEND MELO_HALO_QSB ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb)
    add_custom_command(
        OUTPUT ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/bgover.vert.qsb
        COMMAND ${MELO_QSB_CMD} -b --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                -o ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/bgover.vert.qsb
                ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/bgover.vert
        DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/bgover.vert
        COMMENT "qsb bgover.vert")
    list(APPEND MELO_HALO_QSB ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/bgover.vert.qsb)
    set(MELO_HUELUM_SRC ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/huelum.frag)
    add_custom_command(
        OUTPUT ${MELO_HUELUM_SRC}.qsb
        COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                -o ${MELO_HUELUM_SRC}.qsb ${MELO_HUELUM_SRC}
        DEPENDS ${MELO_HUELUM_SRC}
        COMMENT "qsb huelum.frag")
    add_custom_command(
        OUTPUT ${MELO_SHADER_QSB}
        COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                -o ${MELO_SHADER_QSB} ${MELO_SHADER_SRC}
        DEPENDS ${MELO_SHADER_SRC}
        COMMENT "qsb vinyl.frag")
    set(MELO_BLEND_QSB "")
    foreach(stage vert frag)
        set(_b "")
        if(stage STREQUAL "vert")
            set(_b "-b")
        endif()
        add_custom_command(
            OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/blend.${stage}.qsb
            COMMAND ${MELO_QSB_CMD} ${_b} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                    -o ${CMAKE_CURRENT_BINARY_DIR}/blend.${stage}.qsb
                    ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/blend.${stage}
            DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/blend.${stage}
            COMMENT "qsb blend.${stage}")
        list(APPEND MELO_BLEND_QSB ${CMAKE_CURRENT_BINARY_DIR}/blend.${stage}.qsb)
        add_custom_command(
            OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/blend_tex.${stage}.qsb
            COMMAND ${MELO_QSB_CMD} ${_b} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                    -o ${CMAKE_CURRENT_BINARY_DIR}/blend_tex.${stage}.qsb
                    ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/blend_tex.${stage}
            DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/blend_tex.${stage}
            COMMENT "qsb blend_tex.${stage}")
        list(APPEND MELO_BLEND_QSB ${CMAKE_CURRENT_BINARY_DIR}/blend_tex.${stage}.qsb)
        add_custom_command(
            OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/windowshape.${stage}.qsb
            COMMAND ${MELO_QSB_CMD} ${_b} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                    -o ${CMAKE_CURRENT_BINARY_DIR}/windowshape.${stage}.qsb
                    ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/windowshape.${stage}
            DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/ui/shaders/windowshape.${stage}
            COMMENT "qsb windowshape.${stage}")
        list(APPEND MELO_BLEND_QSB ${CMAKE_CURRENT_BINARY_DIR}/windowshape.${stage}.qsb)
    endforeach()
    set(MELO_VIDEO_QSB "")
    if(MELO_VIDEO_PLANES)
        foreach(vs videoplanes.vert videoplanes_nv12.frag videoplanes_i420.frag)
            set(_b "")
            if(vs MATCHES "\\.vert$")
                set(_b "-b")
            endif()
            add_custom_command(
                OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/${vs}.qsb
                COMMAND ${MELO_QSB_CMD} ${_b} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                        -o ${CMAKE_CURRENT_BINARY_DIR}/${vs}.qsb
                        ${CMAKE_CURRENT_SOURCE_DIR}/src/vis/shaders/${vs}
                DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/vis/shaders/${vs}
                        ${CMAKE_CURRENT_SOURCE_DIR}/src/vis/shaders/mediafilter.glsl
                        ${CMAKE_CURRENT_SOURCE_DIR}/src/vis/shaders/videoplanes_buf.glsl
                COMMENT "qsb ${vs}")
            list(APPEND MELO_VIDEO_QSB ${CMAKE_CURRENT_BINARY_DIR}/${vs}.qsb)
        endforeach()
    endif()
    set_source_files_properties(${MELO_BLEND_QSB} ${MELO_VIDEO_QSB} PROPERTIES GENERATED TRUE)
    qt_add_resources(melo "melo_blend_shaders"
        PREFIX "/melo/shaders"
        BASE ${CMAKE_CURRENT_BINARY_DIR}
        FILES ${MELO_BLEND_QSB} ${MELO_VIDEO_QSB})

    add_custom_target(melo_shaders DEPENDS ${MELO_SHADER_QSB} ${MELO_HUELUM_SRC}.qsb ${MELO_HALO_QSB} ${MELO_BLEND_QSB} ${MELO_VIDEO_QSB})
    add_dependencies(melo melo_shaders)
endif()

qt_add_resources(melo "melo_media_filter" PREFIX "/melo/shaders" BASE src/vis/shaders
    FILES src/vis/shaders/mediafilter.glsl)

find_package(Qt6 COMPONENTS Test QUIET)
if(Qt6Test_FOUND)
    enable_testing()
    function(melo_add_shards name target count)
        if(WIN32)
            add_test(NAME ${name} COMMAND ${target})
            return()
        endif()
        foreach(i RANGE 1 ${count})
            add_test(NAME ${name}-${i}of${count}
                     COMMAND sh -c "b=$0; fns=$(\"$b\" -functions | sed -n 's/()$//p' | awk -v i=$1 -v n=$2 '(NR - 1) % n == i - 1'); [ -n \"$fns\" ] || exit 1; exec \"$b\" $fns"
                             $<TARGET_FILE:${target}> ${i} ${count})
        endforeach()
    endfunction()
    add_executable(tst_themekeys tests/cpp/tst_themekeys.cpp)
    target_compile_definitions(tst_themekeys PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themekeys PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME themekeys COMMAND tst_themekeys)

    add_executable(tst_livescale tests/cpp/tst_livescale.cpp)
    target_include_directories(tst_livescale PRIVATE src/core)
    target_link_libraries(tst_livescale PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME livescale COMMAND tst_livescale)

    if(TARGET melo-mecab)
        add_test(NAME sidecar_readings
                 COMMAND "${MELO_PNPM}" exec vitest run src/readings src/names --maxWorkers=3 --testTimeout=30000
                 WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/sidecar")
        set_tests_properties(sidecar_readings PROPERTIES PROCESSORS 3 ENVIRONMENT
            "MELO_READINGS_BIN=$<TARGET_FILE:melo-mecab>;MELO_READINGS_DIC=${MELO_READINGS_DIC};MELO_READINGS_REQUIRED=1")
    endif()

    add_executable(tst_smbhttp tests/cpp/tst_smbhttp.cpp)
    target_include_directories(tst_smbhttp PRIVATE src/smb)
    target_link_libraries(tst_smbhttp PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME smbhttp COMMAND tst_smbhttp)

    add_executable(tst_windowdecl tests/cpp/tst_windowdecl.cpp src/plugins/WindowShape.cpp)
    target_include_directories(tst_windowdecl PRIVATE src/plugins)
    target_link_libraries(tst_windowdecl PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME windowdecl COMMAND tst_windowdecl)

    add_executable(tst_rpcclient tests/cpp/tst_rpcclient.cpp
        src/rpc/RpcClient.cpp src/rpc/SidecarProcess.cpp src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_rpcclient PRIVATE src/rpc src/core)
    target_link_libraries(tst_rpcclient PRIVATE Qt6::Core Qt6::Network Qt6::Test melo_pluginguard)
    add_test(NAME rpcclient COMMAND tst_rpcclient)

    add_executable(tst_contextmenuguard tests/cpp/tst_contextmenuguard.cpp)
    target_include_directories(tst_contextmenuguard PRIVATE src/core)
    target_link_libraries(tst_contextmenuguard PRIVATE Qt6::Quick Qt6::Test)
    add_test(NAME contextmenuguard COMMAND tst_contextmenuguard)
    set_tests_properties(contextmenuguard PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_shadowregion tests/cpp/tst_shadowregion.cpp)
    target_include_directories(tst_shadowregion PRIVATE src/core)
    target_link_libraries(tst_shadowregion PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME shadowregion COMMAND tst_shadowregion)

    add_executable(tst_popupsizeguard tests/cpp/tst_popupsizeguard.cpp)
    target_include_directories(tst_popupsizeguard PRIVATE src/core)
    target_link_libraries(tst_popupsizeguard PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME popupsizeguard COMMAND tst_popupsizeguard)
    set_tests_properties(popupsizeguard PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_dragoutcome tests/cpp/tst_dragoutcome.cpp src/core/DragOutcome.cpp)
    target_include_directories(tst_dragoutcome PRIVATE src/core)
    target_link_libraries(tst_dragoutcome PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    if(MELO_SIGNAL_SPY)
        target_link_libraries(tst_dragoutcome PRIVATE Qt6::CorePrivate)
        target_compile_definitions(tst_dragoutcome PRIVATE MELO_HAVE_SIGNAL_SPY)
    endif()
    add_test(NAME dragoutcome COMMAND tst_dragoutcome)
    set_tests_properties(dragoutcome PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_backgroundjobs tests/cpp/tst_backgroundjobs.cpp src/core/BackgroundJobs.cpp)
    target_include_directories(tst_backgroundjobs PRIVATE src/core)
    target_link_libraries(tst_backgroundjobs PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME backgroundjobs COMMAND tst_backgroundjobs)
    set_tests_properties(backgroundjobs PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_pickbridge tests/cpp/tst_pickbridge.cpp src/core/PickBridge.cpp)
    target_include_directories(tst_pickbridge PRIVATE src/core)
    target_link_libraries(tst_pickbridge PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
    add_test(NAME pickbridge COMMAND tst_pickbridge)
    set_tests_properties(pickbridge PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_mediafilter tests/cpp/tst_mediafilter.cpp src/media/MediaFilter.cpp)
    target_include_directories(tst_mediafilter PRIVATE src/media)
    target_compile_definitions(tst_mediafilter PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_mediafilter PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME mediafilter COMMAND tst_mediafilter)

    add_executable(tst_thumbdrop tests/cpp/tst_thumbdrop.cpp src/media/ThumbImageProvider.cpp src/media/PictureSigner.cpp
                   src/media/MediaFilter.cpp)
    target_include_directories(tst_thumbdrop PRIVATE src/media src/core)
    target_link_libraries(tst_thumbdrop PRIVATE Qt6::Gui Qt6::Quick Qt6::Network Qt6::Test)
    add_test(NAME thumbdrop COMMAND tst_thumbdrop)

    add_executable(tst_apng tests/cpp/tst_apng.cpp src/core/Apng.cpp src/core/AnimatedImages.cpp src/core/AnimationClock.cpp)
    target_include_directories(tst_apng PRIVATE src/core)
    target_compile_definitions(tst_apng PRIVATE MELO_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data")
    target_link_libraries(tst_apng PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
    add_test(NAME apng COMMAND tst_apng)
    set_tests_properties(apng PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    add_executable(tst_themeformat tests/cpp/tst_themeformat.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_themeformat PRIVATE src/core)
    target_link_libraries(tst_themeformat PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME themeformat COMMAND tst_themeformat)

    add_executable(tst_themepresets tests/cpp/tst_themepresets.cpp src/core/ThemePresets.cpp
        src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_themepresets PRIVATE src/core)
    target_link_libraries(tst_themepresets PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME themepresets COMMAND tst_themepresets)

    add_executable(tst_tint tests/cpp/tst_tint.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_tint PRIVATE src/core)
    target_compile_definitions(tst_tint PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_tint PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME tint COMMAND tst_tint)

    add_executable(tst_tintlayers tests/cpp/tst_tintlayers.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_tintlayers PRIVATE src/core)
    target_link_libraries(tst_tintlayers PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME tintlayers COMMAND tst_tintlayers)

    add_executable(tst_sidecarplugins tests/cpp/tst_sidecarplugins.cpp src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp src/rpc/RpcClient.cpp src/rpc/NodeBootstrap.cpp src/core/LogFile.cpp)
    target_include_directories(tst_sidecarplugins PRIVATE src/core src/rpc)
    target_link_libraries(tst_sidecarplugins PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME sidecarplugins COMMAND tst_sidecarplugins)

    add_executable(tst_pluginarchive tests/cpp/tst_pluginarchive.cpp src/plugins/PluginArchive.cpp
        src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp)
    target_include_directories(tst_pluginarchive PRIVATE src/plugins)
    target_link_libraries(tst_pluginarchive PRIVATE Qt6::Core Qt6::Test ZLIB::ZLIB)
    add_test(NAME pluginarchive COMMAND tst_pluginarchive)

    add_executable(tst_picturebake tests/cpp/tst_picturebake.cpp src/core/PictureBake.cpp src/core/ThemeAssets.cpp
        src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_picturebake PRIVATE src/core src/plugins)
    target_link_libraries(tst_picturebake PRIVATE Qt6::Gui Qt6::Test ZLIB::ZLIB)
    add_test(NAME picturebake COMMAND tst_picturebake)
    set_tests_properties(picturebake PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")


    add_executable(tst_themeswatches
        tests/cpp/tst_themeswatches.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themeswatches PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themeswatches PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themeswatches PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME themeswatches COMMAND tst_themeswatches)

    add_executable(tst_themeassets
        tests/cpp/tst_themeassets.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themeassets PRIVATE src/core src/rpc src/plugins)
    target_compile_definitions(tst_themeassets PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themeassets PRIVATE Qt6::Gui Qt6::Qml Qt6::Test ZLIB::ZLIB)
    add_test(NAME themeassets COMMAND tst_themeassets)
    set_tests_properties(themeassets PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    set_tests_properties(themeswatches PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themeimport
        tests/cpp/tst_themeimport.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themeimport PRIVATE src/core src/rpc src/plugins)
    target_link_libraries(tst_themeimport PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test ZLIB::ZLIB)
    target_compile_definitions(tst_themeimport PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    add_test(NAME themeimport COMMAND tst_themeimport)
    set_tests_properties(themeimport PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_splashchoice
        tests/cpp/tst_splashchoice.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_splashchoice PRIVATE src/core src/rpc src/plugins)
    target_link_libraries(tst_splashchoice PRIVATE Qt6::Gui Qt6::Qml Qt6::Test ZLIB::ZLIB)
    add_test(NAME splashchoice COMMAND tst_splashchoice)
    set_tests_properties(splashchoice PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themebuiltin
        tests/cpp/tst_themebuiltin.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themebuiltin PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themebuiltin PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themebuiltin PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME themebuiltin COMMAND tst_themebuiltin)
    set_tests_properties(themebuiltin PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_thememodern
        tests/cpp/tst_thememodern.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_thememodern PRIVATE src/core src/rpc)
    target_compile_definitions(tst_thememodern PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_thememodern PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME thememodern COMMAND tst_thememodern)
    set_tests_properties(thememodern PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_barpanels
        tests/cpp/tst_barpanels.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_barpanels PRIVATE src/core src/rpc)
    target_compile_definitions(tst_barpanels PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_barpanels PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME barpanels COMMAND tst_barpanels -iterations 1)
    set_tests_properties(barpanels PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_barstacks
        tests/cpp/tst_barstacks.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_barstacks PRIVATE src/core src/rpc)
    target_compile_definitions(tst_barstacks PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_barstacks PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME barstacks COMMAND tst_barstacks)
    set_tests_properties(barstacks PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_thememigration
        tests/cpp/tst_thememigration.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_thememigration PRIVATE src/core src/rpc)
    target_compile_definitions(tst_thememigration PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_thememigration PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME thememigration COMMAND tst_thememigration)
    set_tests_properties(thememigration PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themepresetsstore
        tests/cpp/tst_themepresetsstore.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themepresetsstore PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themepresetsstore PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themepresetsstore PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    find_package(Qt6 REQUIRED COMPONENTS GuiPrivate)
    target_link_libraries(tst_themepresetsstore PRIVATE Qt6::GuiPrivate)
    add_test(NAME themepresetsstore COMMAND tst_themepresetsstore)
    set_tests_properties(themepresetsstore PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themedraft
        tests/cpp/tst_themedraft.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themedraft PRIVATE src/core src/rpc)
    target_link_libraries(tst_themedraft PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME themedraft COMMAND tst_themedraft)
    set_tests_properties(themedraft PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themefuzz
        tests/cpp/tst_themefuzz.cpp tests/cpp/themefuzz.h
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themefuzz PRIVATE src/core src/rpc tests/cpp)
    target_compile_definitions(tst_themefuzz PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themefuzz PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME themefuzz COMMAND tst_themefuzz)
    set_tests_properties(themefuzz PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QTEST_FUNCTION_TIMEOUT=900000" TIMEOUT 900)

    add_executable(tst_themetree
        tests/cpp/tst_themetree.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themetree PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themetree PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themetree PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME themetree COMMAND tst_themetree)
    set_tests_properties(themetree PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_QPA_PLATFORMTHEME=")

    add_executable(tst_previewbaker
        tests/cpp/tst_previewbaker.cpp
        src/core/PreviewBaker.cpp
        src/core/PlayerState.h src/core/Track.h
        src/core/PreviewStore.cpp
        src/media/ThumbImageProvider.cpp
        src/media/PictureSigner.cpp
        src/media/MediaFilter.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_previewbaker PRIVATE src/core src/media src/rpc)
    target_compile_definitions(tst_previewbaker PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_previewbaker PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Network Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME previewbaker COMMAND tst_previewbaker)
    set_tests_properties(previewbaker PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QSG_RHI_BACKEND=opengl")

    add_executable(tst_earlysettings
        tests/cpp/tst_earlysettings.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_earlysettings PRIVATE src/core src/rpc)
    target_compile_definitions(tst_earlysettings PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_earlysettings PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME earlysettings COMMAND tst_earlysettings)
    set_tests_properties(earlysettings PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_themedefault
        tests/cpp/tst_themedefault.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themedefault PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themedefault PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themedefault PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME themedefault COMMAND tst_themedefault)
    set_tests_properties(themedefault PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_glyphimport tests/cpp/tst_glyphimport.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_glyphimport PRIVATE src/core)
    target_link_libraries(tst_glyphimport PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME glyphimport COMMAND tst_glyphimport)

    add_executable(tst_blursupport tests/cpp/tst_blursupport.cpp)
    target_include_directories(tst_blursupport PRIVATE src/core)
    target_link_libraries(tst_blursupport PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME blursupport COMMAND tst_blursupport)

    add_executable(tst_jsboundary tests/cpp/tst_jsboundary.cpp src/core/Track.h)
    target_include_directories(tst_jsboundary PRIVATE src/core)
    target_link_libraries(tst_jsboundary PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME jsboundary COMMAND tst_jsboundary)

    add_executable(tst_fontreactive tests/cpp/tst_fontreactive.cpp)
    target_compile_definitions(tst_fontreactive PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_fontreactive PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME fontreactive COMMAND tst_fontreactive)

    add_executable(tst_themefonts
        tests/cpp/tst_themefonts.cpp
        src/core/PreviewStore.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_themefonts PRIVATE src/core src/rpc)
    target_compile_definitions(tst_themefonts PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themefonts PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME themefonts COMMAND tst_themefonts)
    set_tests_properties(themefonts PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/no-system-fonts.conf")

    add_executable(tst_emojitext tests/cpp/tst_emojitext.cpp)
    target_compile_definitions(tst_emojitext PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_emojitext PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME emojitext COMMAND tst_emojitext)
    set_tests_properties(emojitext PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    get_target_property(_melo_qmake_exe Qt6::qmake IMPORTED_LOCATION)
    get_filename_component(_melo_qt_bin "${_melo_qmake_exe}" DIRECTORY)
    find_program(MELO_QMLTESTRUNNER NAMES qmltestrunner-qt6 qmltestrunner
                 NAMES_PER_DIR
                 HINTS "${_melo_qt_bin}" "${QT6_INSTALL_PREFIX}/bin"
                       /usr/lib64/qt6/bin /usr/lib/qt6/bin)
    if(MELO_QMLTESTRUNNER)
        file(GLOB MELO_QML_TESTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_*.qml")
        set(_melo_qml_env "QT_QPA_PLATFORM=offscreen")
        if(WIN32)
            list(APPEND _melo_qml_env "QT_QPA_FONTDIR=${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts")
            list(APPEND _melo_qml_env "QT_QUICK_CONTROLS_STYLE=Fusion")
        endif()
        foreach(qt_file ${MELO_QML_TESTS})
            get_filename_component(qt_name ${qt_file} NAME_WE)
            set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${qt_file})
            file(STRINGS ${qt_file} _melo_own REGEX "^// ctest: own run: test_[A-Za-z0-9_]+$")
            list(TRANSFORM _melo_own REPLACE "^// ctest: own run: " "")
            set(_melo_runs ${qt_name})
            set(_melo_fns_${qt_name} "")
            if(_melo_own)
                file(STRINGS ${qt_file} _melo_case REGEX "^        name: \"[A-Za-z0-9_]+\"$" LIMIT_COUNT 1)
                string(REGEX REPLACE ".*\"(.*)\"" "\\1" _melo_case "${_melo_case}")
                file(STRINGS ${qt_file} _melo_fns REGEX "^        function test_[A-Za-z0-9_]+\\(")
                list(TRANSFORM _melo_fns REPLACE "^        function (test_[A-Za-z0-9_]+)\\(.*" "\\1")
                list(FILTER _melo_fns EXCLUDE REGEX "_data$")
                foreach(_fn ${_melo_fns})
                    if(NOT _fn IN_LIST _melo_own)
                        list(APPEND _melo_fns_${qt_name} "${_melo_case}::${_fn}")
                    endif()
                endforeach()
                foreach(_fn ${_melo_own})
                    list(APPEND _melo_runs ${qt_name}-${_fn})
                    set(_melo_fns_${qt_name}-${_fn} "${_melo_case}::${_fn}")
                endforeach()
            endif()
            set(_melo_test_env "${_melo_qml_env}")
            if(UNIX)
                list(APPEND _melo_test_env "FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/bundled-fonts.conf")
            endif()
            file(STRINGS ${qt_file} _melo_reads REGEX "^// ctest: file reads$")
            if(_melo_reads)
                list(APPEND _melo_test_env "QML_XHR_ALLOW_FILE_READ=1")
            endif()
            file(STRINGS ${qt_file} _melo_stubs REGEX "^// ctest: melo stubs$")
            if(_melo_stubs)
                list(APPEND _melo_test_env "QML_IMPORT_PATH=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/stubs")
            endif()
            foreach(qt_run ${_melo_runs})
                if(UNIX)
                    add_test(NAME ${qt_run}
                             COMMAND sh -c "if [ -n \"$DISPLAY\" ]; then export QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl; fi; r=$0; f=$1; shift; exec \"$r\" -input \"$f\" \"$@\""
                                     ${MELO_QMLTESTRUNNER} ${qt_file} ${_melo_fns_${qt_run}})
                else()
                    add_test(NAME ${qt_run}
                             COMMAND ${CMAKE_COMMAND}
                                     -DRUNNER=${MELO_QMLTESTRUNNER} -DINPUT=${qt_file}
                                     "-DFUNCTIONS=${_melo_fns_${qt_run}}"
                                     -DOUT=${CMAKE_BINARY_DIR}/qmltest-${qt_run}.txt
                                     -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/cmake/run_qmltest.cmake)
                endif()
                set_tests_properties(${qt_run} PROPERTIES ENVIRONMENT "${_melo_test_env}")
            endforeach()
        endforeach()
        add_test(NAME tst_imagefills_dpr-scaled
                 COMMAND ${MELO_QMLTESTRUNNER} -input
                         ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_imagefills_dpr.qml)
        set_tests_properties(tst_imagefills_dpr-scaled PROPERTIES
            ENVIRONMENT "${_melo_qml_env};QT_SCALE_FACTOR=2")
        add_test(NAME tst_outline-1.9
                 COMMAND ${MELO_QMLTESTRUNNER} -input
                         ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_outline.qml)
        set_tests_properties(tst_outline-1.9 PROPERTIES
            ENVIRONMENT "${_melo_qml_env};QT_SCALE_FACTOR=1.9")
        if(UNIX)
            foreach(_melo_wf tst_capcentre tst_tabfit)
                add_test(NAME ${_melo_wf}-winfonts
                         COMMAND ${MELO_QMLTESTRUNNER} -input
                                 ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/${_melo_wf}.qml)
                set_tests_properties(${_melo_wf}-winfonts PROPERTIES
                    ENVIRONMENT "${_melo_qml_env};QML_XHR_ALLOW_FILE_READ=1;FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/windows-fonts.conf")
            endforeach()
            add_test(NAME tst_settingsrows-winfonts
                     COMMAND ${MELO_QMLTESTRUNNER} -input ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_settingsrows.qml
                             SettingsSources::test_e2_settings_keeps_its_width
                             SettingsSources::test_k_order_chips_wrap_at_the_least_width
                             SettingsSources::test_p_audio_rows_fit_the_least_width)
            set_tests_properties(tst_settingsrows-winfonts PROPERTIES
                ENVIRONMENT "${_melo_qml_env};QML_IMPORT_PATH=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/stubs;FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/windows-fonts.conf")
        endif()
    else()
        message(WARNING "qmltestrunner not found — the QML suites will not run")
    endif()
    foreach(t tst_styledfills tst_edgefills tst_imagefills tst_imagefills_dpr
              tst_toonfills tst_borderblur tst_fillcache tst_scrollfills)
        if(TEST ${t})
            set_tests_properties(${t} PROPERTIES RUN_SERIAL TRUE)
        endif()
    endforeach()

    add_executable(tst_pinmode tests/cpp/tst_pinmode.cpp src/core/PinMode.h)
    target_include_directories(tst_pinmode PRIVATE src/core)
    target_link_libraries(tst_pinmode PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME pinmode COMMAND tst_pinmode)

    add_executable(tst_minifollow tests/cpp/tst_minifollow.cpp src/core/MiniFollow.h)
    target_include_directories(tst_minifollow PRIVATE src/core)
    target_link_libraries(tst_minifollow PRIVATE Qt6::Core Qt6::Qml Qt6::Test)
    add_test(NAME minifollow COMMAND tst_minifollow)

    add_executable(tst_opacityconfirm tests/cpp/tst_opacityconfirm.cpp src/core/OpacityConfirm.h)
    target_include_directories(tst_opacityconfirm PRIVATE src/core)
    target_link_libraries(tst_opacityconfirm PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME opacityconfirm COMMAND tst_opacityconfirm)

    add_executable(tst_librarystore
        tests/cpp/tst_librarystore.cpp
        src/core/LibraryStore.cpp
        src/core/LibraryStore.h
        src/core/JsonRowModel.h
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_librarystore PRIVATE src/core src/rpc)
    target_compile_definitions(tst_librarystore PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-playfail-sidecar.mjs")
    target_link_libraries(tst_librarystore PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME librarystore COMMAND tst_librarystore)
    set_tests_properties(librarystore PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_subscriptionstore
        tests/cpp/tst_subscriptionstore.cpp
        src/core/SubscriptionStore.cpp
        src/core/SubscriptionStore.h
        src/core/SubscriptionReader.cpp
        src/core/SubscriptionReader.h
        src/core/JsonRowModel.h
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_subscriptionstore PRIVATE src/core src/rpc)
    target_link_libraries(tst_subscriptionstore PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME subscriptionstore COMMAND tst_subscriptionstore)
    set_tests_properties(subscriptionstore PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_pluginsecrets tests/cpp/tst_pluginsecrets.cpp
        src/core/PluginSecrets.cpp src/core/PluginSecrets.h src/core/Keyring.cpp src/core/Keyring.h)
    target_include_directories(tst_pluginsecrets PRIVATE src/core)
    target_link_libraries(tst_pluginsecrets PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME pluginsecrets COMMAND tst_pluginsecrets)

    find_program(MELO_DBUS_RUN_SESSION dbus-run-session)
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND MELO_DBUS_RUN_SESSION)
        add_executable(tst_secretservice tests/cpp/tst_secretservice.cpp
            src/core/SecretServiceKeyring.cpp src/core/SecretServiceKeyring.h src/core/Keyring.h)
        target_include_directories(tst_secretservice PRIVATE src/core)
        target_link_libraries(tst_secretservice PRIVATE Qt6::Core Qt6::DBus Qt6::Test)
        add_test(NAME secretservice COMMAND ${MELO_DBUS_RUN_SESSION}
                 --config-file=${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/dbus-session.conf
                 -- $<TARGET_FILE:tst_secretservice>)
        set_tests_properties(secretservice PROPERTIES ENVIRONMENT "MELO_PRIVATE_BUS=1")

        add_executable(tst_portalparent tests/cpp/tst_portalparent.cpp
            src/core/PortalDialog.cpp src/core/PortalDialog.h src/core/PortalParent.h)
        target_include_directories(tst_portalparent PRIVATE src/core)
        target_link_libraries(tst_portalparent PRIVATE Qt6::Gui Qt6::DBus Qt6::Test)
        add_test(NAME portalparent COMMAND ${MELO_DBUS_RUN_SESSION}
                 --config-file=${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/dbus-session.conf
                 -- $<TARGET_FILE:tst_portalparent>)
        set_tests_properties(portalparent PROPERTIES
            ENVIRONMENT "MELO_PRIVATE_BUS=1;QT_QPA_PLATFORM=offscreen")
    endif()

    add_executable(tst_subscriptionreader
        tests/cpp/tst_subscriptionreader.cpp
        src/core/SubscriptionStore.cpp
        src/core/SubscriptionStore.h
        src/core/SubscriptionReader.cpp
        src/core/SubscriptionReader.h
        src/core/JsonRowModel.h
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_subscriptionreader PRIVATE src/core src/rpc)
    target_link_libraries(tst_subscriptionreader PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME subscriptionreader COMMAND tst_subscriptionreader)
    set_tests_properties(subscriptionreader PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_splash tests/cpp/tst_splash.cpp)
    target_compile_definitions(tst_splash PRIVATE MELO_BIN="$<TARGET_FILE:${MELO_EXE_TARGET}>"
                               MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}"
                               MELO_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data")
    target_link_libraries(tst_splash PRIVATE Qt6::Gui Qt6::Test)
    add_dependencies(tst_splash ${MELO_EXE_TARGET})
    add_test(NAME splash COMMAND tst_splash)

    add_executable(tst_splashshape tests/cpp/tst_splashshape.cpp src/core/SplashShape.h)
    target_link_libraries(tst_splashshape PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME splashshape COMMAND tst_splashshape)

    add_executable(tst_stableqmldir tests/cpp/tst_stableqmldir.cpp src/core/StableQmlDir.h)
    target_include_directories(tst_stableqmldir PRIVATE src/core)
    target_link_libraries(tst_stableqmldir PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME stableqmldir COMMAND tst_stableqmldir)

    add_executable(tst_jsonrowmodel tests/cpp/tst_jsonrowmodel.cpp src/core/JsonRowModel.h)
    target_include_directories(tst_jsonrowmodel PRIVATE src/core)
    target_link_libraries(tst_jsonrowmodel PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME jsonrowmodel COMMAND tst_jsonrowmodel)

    add_executable(tst_portalfilter tests/cpp/tst_portalfilter.cpp src/core/PortalFilter.h)
    target_include_directories(tst_portalfilter PRIVATE src/core)
    target_link_libraries(tst_portalfilter PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME portalfilter COMMAND tst_portalfilter)

    add_executable(tst_trackvideoid tests/cpp/tst_trackvideoid.cpp src/core/TrackVideoId.h)
    target_include_directories(tst_trackvideoid PRIVATE src/core)
    target_link_libraries(tst_trackvideoid PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME trackvideoid COMMAND tst_trackvideoid)

    add_executable(tst_fileurl tests/cpp/tst_fileurl.cpp src/core/FileUrl.h)
    target_include_directories(tst_fileurl PRIVATE src/core)
    target_link_libraries(tst_fileurl PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME fileurl COMMAND tst_fileurl)

    add_executable(tst_paths tests/cpp/tst_paths.cpp src/core/paths.h)
    target_include_directories(tst_paths PRIVATE src/core)
    target_link_libraries(tst_paths PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME paths COMMAND tst_paths)

    add_executable(tst_configimport tests/cpp/tst_configimport.cpp src/core/ConfigImport.cpp)
    target_include_directories(tst_configimport PRIVATE src/core)
    target_link_libraries(tst_configimport PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME configimport COMMAND tst_configimport)

    add_executable(tst_spectrumarbiter
        tests/cpp/tst_spectrumarbiter.cpp
        src/vis/SpectrumSource.cpp
        src/vis/SpectrumSource.h)
    target_include_directories(tst_spectrumarbiter PRIVATE src/vis)
    target_link_libraries(tst_spectrumarbiter PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME spectrumarbiter COMMAND tst_spectrumarbiter)

    if(UNIX AND NOT APPLE AND MELO_MEDIA_LIBS)
        add_executable(tst_blendmodes tests/cpp/tst_blendmodes.cpp src/ui/BlendItem.cpp)
        target_include_directories(tst_blendmodes PRIVATE src/ui)
        target_link_libraries(tst_blendmodes PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
        target_compile_definitions(tst_blendmodes PRIVATE
            MELO_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml")
        qt_add_resources(tst_blendmodes "tst_blend_shaders"
            PREFIX "/melo/shaders"
            BASE ${CMAKE_CURRENT_BINARY_DIR}
            FILES ${MELO_BLEND_QSB})
        add_dependencies(tst_blendmodes melo_shaders)
        set(_melo_gl_run "if [ -n \"$DISPLAY\" ]; then export QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl; fi; exec \"$0\"")
        add_test(NAME blendmodes COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_blendmodes>)
        set_tests_properties(blendmodes PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

        add_executable(tst_windowmask tests/cpp/tst_windowmask.cpp src/ui/WindowShapeItem.cpp)
        target_include_directories(tst_windowmask PRIVATE src/ui src/core)
        target_link_libraries(tst_windowmask PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Qml Qt6::Quick Qt6::Test)
        add_test(NAME windowmask COMMAND tst_windowmask)
        set_tests_properties(windowmask PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        add_test(NAME windowmask-scaled COMMAND tst_windowmask)
        set_tests_properties(windowmask-scaled PROPERTIES
            ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_SCALE_FACTOR=2")

        add_executable(tst_framehold tests/cpp/tst_framehold.cpp src/core/FrameHold.h)
        target_include_directories(tst_framehold PRIVATE src/core)
        target_link_libraries(tst_framehold PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
        add_test(NAME framehold COMMAND tst_framehold)
        set_tests_properties(framehold PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        add_executable(tst_nextframe tests/cpp/tst_nextframe.cpp src/core/NextFrame.h)
        target_include_directories(tst_nextframe PRIVATE src/core)
        target_link_libraries(tst_nextframe PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
        add_test(NAME nextframe COMMAND tst_nextframe)
        set_tests_properties(nextframe PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QSG_RENDER_LOOP=basic")
        add_executable(tst_videosurface tests/cpp/tst_videosurface.cpp src/vis/VideoSurface.cpp src/vis/VideoSurface.h
                       src/media/MediaFilter.cpp)
        target_include_directories(tst_videosurface PRIVATE src/vis src/audio src/media)
        target_compile_definitions(tst_videosurface PRIVATE MELO_VIDEOSURFACE_TEST)
        target_link_libraries(tst_videosurface PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
        add_test(NAME videosurface COMMAND tst_videosurface)
        set_tests_properties(videosurface PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        if(MELO_VIDEO_PLANES)
            add_executable(tst_videoplanes tests/cpp/tst_videoplanes.cpp
                src/vis/VideoSurface.cpp src/vis/VideoPlanes.cpp src/media/MediaFilter.cpp)
            target_include_directories(tst_videoplanes PRIVATE src/vis src/audio src/media)
            target_compile_definitions(tst_videoplanes PRIVATE MELO_VIDEO_PLANES MELO_VIDEOPLANES_TEST)
            target_link_libraries(tst_videoplanes PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::GuiPrivate Qt6::Test)
            qt_add_resources(tst_videoplanes "tst_video_shaders"
                PREFIX "/melo/shaders"
                BASE ${CMAKE_CURRENT_BINARY_DIR}
                FILES ${MELO_VIDEO_QSB})
            add_custom_command(
                OUTPUT ${CMAKE_CURRENT_BINARY_DIR}/videoplanes_unlinkable.frag.qsb
                COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12
                        -o ${CMAKE_CURRENT_BINARY_DIR}/videoplanes_unlinkable.frag.qsb
                        ${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/shaders/videoplanes_unlinkable.frag
                DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/shaders/videoplanes_unlinkable.frag
                        ${CMAKE_CURRENT_SOURCE_DIR}/src/vis/shaders/videoplanes_buf.glsl
                COMMENT "qsb videoplanes_unlinkable.frag")
            set_source_files_properties(${CMAKE_CURRENT_BINARY_DIR}/videoplanes_unlinkable.frag.qsb
                PROPERTIES GENERATED TRUE)
            qt_add_resources(tst_videoplanes "tst_video_unlinkable"
                PREFIX "/melo/test"
                BASE ${CMAKE_CURRENT_BINARY_DIR}
                FILES ${CMAKE_CURRENT_BINARY_DIR}/videoplanes_unlinkable.frag.qsb)
            add_dependencies(tst_videoplanes melo_shaders)
            add_test(NAME videoplanes COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_videoplanes>)
            set_tests_properties(videoplanes PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        endif()

        add_executable(tst_shaderblocks tests/cpp/tst_shaderblocks.cpp)
        target_link_libraries(tst_shaderblocks PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Test)
        target_compile_definitions(tst_shaderblocks PRIVATE MELO_BINARY_DIR="${CMAKE_CURRENT_BINARY_DIR}")
        if(MELO_VIDEO_PLANES)
            target_compile_definitions(tst_shaderblocks PRIVATE MELO_VIDEO_PLANES)
        endif()
        add_dependencies(tst_shaderblocks melo_shaders)
        add_test(NAME shaderblocks COMMAND tst_shaderblocks)

        add_executable(tst_mediafiltergl tests/cpp/tst_mediafiltergl.cpp src/media/MediaFilter.cpp src/vis/MediaFilterGL.h)
        target_include_directories(tst_mediafiltergl PRIVATE src/media src/vis)
        target_compile_definitions(tst_mediafiltergl PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_mediafiltergl PRIVATE Qt6::Gui Qt6::OpenGL Qt6::Test)
        add_test(NAME mediafiltergl COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_mediafiltergl>)
        set_tests_properties(mediafiltergl PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

        add_executable(tst_visualizer
            tests/cpp/tst_visualizer.cpp
            src/vis/VisualizerItem.cpp
            src/vis/VisualizerItem.h
            src/vis/ProjectMWrapper.cpp
            src/vis/ProjectMWrapper.h
            src/media/MediaFilter.cpp)
        target_include_directories(tst_visualizer PRIVATE src/vis src/audio src/media)
        target_compile_definitions(tst_visualizer PRIVATE
            USE_PROJECTM4
            MELO_DEV_PRESET_DIR="${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets")
        target_link_libraries(tst_visualizer PRIVATE
            Qt6::Gui Qt6::Quick Qt6::OpenGL Qt6::Test ${MELO_PM_LIBS})
        add_test(NAME visualizer COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_visualizer>)
        set_tests_properties(visualizer PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    endif()

    add_executable(tst_bgpicture tests/cpp/tst_bgpicture.cpp src/vis/BackgroundItem.cpp src/core/AnimationClock.cpp)
    target_include_directories(tst_bgpicture PRIVATE src/vis src/core)
    target_link_libraries(tst_bgpicture PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME bgpicture COMMAND tst_bgpicture)

    add_executable(tst_depthplanes tests/cpp/tst_depthplanes.cpp src/ui/DepthPlane.cpp)
    target_include_directories(tst_depthplanes PRIVATE src/ui)
    target_compile_definitions(tst_depthplanes PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_depthplanes PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME depthplanes COMMAND tst_depthplanes)
    set_tests_properties(depthplanes PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    if(UNIX)
        add_executable(tst_plugincontainment
            tests/cpp/tst_plugincontainment.cpp
            src/plugins/PluginUiHost.cpp
            src/plugins/MeloUiArchives.cpp
            src/plugins/MeloUiArchives.h
            src/plugins/SkinArchive.cpp
            src/plugins/SkinImageProvider.cpp
            src/plugins/ZipReader.cpp
            src/plugins/SlotMap.cpp
            src/plugins/Occupancy.cpp
            src/plugins/BarButtons.cpp
            src/plugins/CommandMap.cpp
            src/ui/BlendItem.cpp)
        target_include_directories(tst_plugincontainment PRIVATE src/plugins src/core src/vis src/ui)
        target_compile_definitions(tst_plugincontainment PRIVATE
            MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
            MELO_TEST_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures"
            MELO_REPO_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_plugincontainment PRIVATE
            Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test ZLIB::ZLIB)
        add_dependencies(tst_plugincontainment melo_plugin_imports)
        add_test(NAME plugincontainment COMMAND tst_plugincontainment)
    endif()
    add_test(NAME pluginimports-copy
             COMMAND ${CMAKE_COMMAND}
                     -DQT_QML_DIR=${MELO_QT_QML_DIR}
                     -DOUT_DIR=${CMAKE_BINARY_DIR}/plugin-qml-imports-copytest
                     -DGENERATOR=${CMAKE_CURRENT_SOURCE_DIR}/cmake/GeneratePluginImports.cmake
                     -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/cmake/tst_pluginimports_copy.cmake)

    add_executable(tst_plaintextfetch tests/cpp/tst_plaintextfetch.cpp)
    target_compile_definitions(tst_plaintextfetch PRIVATE MELO_QML_SRC="${CMAKE_CURRENT_SOURCE_DIR}/src/qml")
    target_link_libraries(tst_plaintextfetch PRIVATE Qt6::Core Qt6::Gui Qt6::Quick Qt6::Qml Qt6::Network Qt6::Test)
    add_test(NAME plaintextfetch COMMAND tst_plaintextfetch)

    add_executable(tst_queueview
        tests/cpp/tst_queueview.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h)
    target_include_directories(tst_queueview PRIVATE src/plugins src/core)
    target_link_libraries(tst_queueview PRIVATE Qt6::Core Qt6::Qml Qt6::Test)
    add_test(NAME queueview COMMAND tst_queueview)

    add_executable(tst_audioengine
        tests/cpp/tst_audioengine.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp
        src/core/PlayerState.h
        src/core/Track.h)
    target_include_directories(tst_audioengine PRIVATE src/audio src/core src/vis)
    target_compile_definitions(tst_audioengine PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_audioengine PRIVATE
        Qt6::Core Qt6::Qml Qt6::Network Qt6::Test ${MELO_GST_LIB})
    melo_add_shards(audioengine tst_audioengine 8)
    add_executable(tst_pipewirerate tests/cpp/tst_pipewirerate.cpp)
    target_include_directories(tst_pipewirerate PRIVATE src/audio)
    target_link_libraries(tst_pipewirerate PRIVATE Qt6::Core Qt6::Test)
    if(PIPEWIRE_FOUND)
        target_link_libraries(tst_pipewirerate PRIVATE melo_pwvolume)
    endif()
    add_test(NAME pipewirerate COMMAND tst_pipewirerate)

    add_executable(tst_audiodevices
        tests/cpp/tst_audiodevices.cpp
        src/audio/AudioDevices.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_audiodevices PRIVATE src/audio src/core src/rpc)
    target_link_libraries(tst_audiodevices PRIVATE Qt6::Gui Qt6::Qml Qt6::Network Qt6::Test ${MELO_GST_LIB})
    add_test(NAME audiodevices COMMAND tst_audiodevices)

    add_executable(tst_startupsound
        tests/cpp/tst_startupsound.cpp
        src/audio/StartupSound.cpp
        src/audio/AudioDevices.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    qt_add_resources(tst_startupsound "tst_sounds" PREFIX "/melo/sounds" BASE resources/sounds
                     FILES resources/sounds/startup.mp3)
    target_include_directories(tst_startupsound PRIVATE src/audio src/core src/rpc src/vis)
    target_compile_definitions(tst_startupsound PRIVATE MELO_BIN="$<TARGET_FILE:${MELO_EXE_TARGET}>")
    target_link_libraries(tst_startupsound PRIVATE Qt6::Gui Qt6::Qml Qt6::Network Qt6::Test ${MELO_GST_LIB})
    add_dependencies(tst_startupsound ${MELO_EXE_TARGET})
    add_test(NAME startupsound COMMAND tst_startupsound)
    set_tests_properties(startupsound PROPERTIES ENVIRONMENT "MELO_FAKE_SINK=1")

    add_executable(tst_gstcheck tests/cpp/tst_gstcheck.cpp src/audio/GstCheck.cpp)
    target_include_directories(tst_gstcheck PRIVATE src/audio)
    target_compile_definitions(tst_gstcheck PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_gstcheck PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME gstcheck COMMAND tst_gstcheck)
    add_executable(tst_libavranks tests/cpp/tst_libavranks.cpp src/audio/LibavRanks.h src/audio/StreamDemux.h)
    target_include_directories(tst_libavranks PRIVATE src/audio)
    target_link_libraries(tst_libavranks PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME libavranks COMMAND tst_libavranks)
    add_executable(tst_decodable tests/cpp/tst_decodable.cpp src/audio/Decodable.h src/audio/StreamDemux.h)
    target_include_directories(tst_decodable PRIVATE src/audio)
    target_link_libraries(tst_decodable PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME decodable COMMAND tst_decodable)
    add_executable(tst_pcmqueue tests/cpp/tst_pcmqueue.cpp)
    target_include_directories(tst_pcmqueue PRIVATE src/audio)
    target_link_libraries(tst_pcmqueue PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME pcmqueue COMMAND tst_pcmqueue)

    add_executable(tst_skipbounds tests/cpp/tst_skipbounds.cpp src/core/SkipBounds.h)
    target_include_directories(tst_skipbounds PRIVATE src/core)
    target_link_libraries(tst_skipbounds PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME skipbounds COMMAND tst_skipbounds)

    add_executable(tst_opensslenv tests/cpp/tst_opensslenv.cpp src/core/OpenSslEnv.h)
    target_include_directories(tst_opensslenv PRIVATE src/core)
    target_link_libraries(tst_opensslenv PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME opensslenv COMMAND tst_opensslenv)

    add_executable(tst_playline tests/cpp/tst_playline.cpp src/core/PlayLine.h)
    target_include_directories(tst_playline PRIVATE src/core)
    target_link_libraries(tst_playline PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME playline COMMAND tst_playline)

    add_executable(tst_signalpathrows tests/cpp/tst_signalpathrows.cpp src/core/SignalPathRows.h)
    target_include_directories(tst_signalpathrows PRIVATE src/core src/audio)
    target_link_libraries(tst_signalpathrows PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME signalpathrows COMMAND tst_signalpathrows)

    add_executable(tst_tscontinuity tests/cpp/tst_tscontinuity.cpp src/audio/TsContinuity.h)
    target_include_directories(tst_tscontinuity PRIVATE src/audio)
    target_link_libraries(tst_tscontinuity PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME tscontinuity COMMAND tst_tscontinuity)

    add_executable(tst_videoframes tests/cpp/tst_videoframes.cpp
        src/audio/VideoFrame.h src/audio/VideoFrameRing.h src/audio/VideoCodecs.h src/vis/VideoColorMatrix.h)
    target_include_directories(tst_videoframes PRIVATE src/audio src/vis)
    target_link_libraries(tst_videoframes PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME videoframes COMMAND tst_videoframes)

    add_executable(tst_videowanted tests/cpp/tst_videowanted.cpp src/core/VideoRequest.h src/core/PlayerState.h
        src/core/Track.h)
    target_include_directories(tst_videowanted PRIVATE src/core)
    target_link_libraries(tst_videowanted PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME videowanted COMMAND tst_videowanted)

    if(UNIX)
        add_executable(tst_logfile tests/cpp/tst_logfile.cpp src/core/LogFile.cpp)
        target_include_directories(tst_logfile PRIVATE src/core)
        target_link_libraries(tst_logfile PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME logfile COMMAND tst_logfile)
    endif()

    add_executable(tst_accountreads tests/cpp/tst_accountreads.cpp)
    target_compile_definitions(tst_accountreads PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_accountreads PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME accountreads COMMAND tst_accountreads)
    set_tests_properties(accountreads PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    if(UNIX)
        add_executable(tst_appimageupdate tests/cpp/tst_appimageupdate.cpp
            src/core/Zsync.cpp src/core/ZsyncJob.cpp src/core/AppImageUpdater.cpp src/core/UpdateRollback.cpp)
        target_include_directories(tst_appimageupdate PRIVATE src/core)
        target_compile_definitions(tst_appimageupdate PRIVATE
            MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_appimageupdate PRIVATE Qt6::Core Qt6::Network Qt6::Test)
        add_test(NAME appimageupdate COMMAND tst_appimageupdate)

        add_executable(tst_desktopentry tests/cpp/tst_desktopentry.cpp src/core/DesktopEntry.cpp)
        target_include_directories(tst_desktopentry PRIVATE src/core)
        qt_add_resources(tst_desktopentry "tst_desktop_entry" PREFIX "/melo/desktop" BASE resources
                         FILES resources/melo.desktop resources/melo.png)
        target_compile_definitions(tst_desktopentry PRIVATE
            MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_desktopentry PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME desktopentry COMMAND tst_desktopentry)
    endif()

    add_executable(tst_singleinstance tests/cpp/tst_singleinstance.cpp)
    target_include_directories(tst_singleinstance PRIVATE src/core)
    target_link_libraries(tst_singleinstance PRIVATE Qt6::Core Qt6::Gui Qt6::Network Qt6::Test)
    add_test(NAME singleinstance COMMAND tst_singleinstance)
    set_tests_properties(singleinstance PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_releasecheck tests/cpp/tst_releasecheck.cpp src/core/ReleaseCheck.cpp)
    target_include_directories(tst_releasecheck PRIVATE src/core)
    target_compile_definitions(tst_releasecheck PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_releasecheck PRIVATE Qt6::Core Qt6::Gui Qt6::Network Qt6::Test melo_pluginguard)
    add_test(NAME releasecheck COMMAND tst_releasecheck)

    add_executable(tst_updatechannel tests/cpp/tst_updatechannel.cpp)
    target_include_directories(tst_updatechannel PRIVATE src/core)
    target_link_libraries(tst_updatechannel PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME updatechannel COMMAND tst_updatechannel)

    add_executable(tst_onboardingwindow tests/cpp/tst_onboardingwindow.cpp)
    target_compile_definitions(tst_onboardingwindow PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_onboardingwindow PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME onboardingwindow COMMAND tst_onboardingwindow)
    set_tests_properties(onboardingwindow PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_updaterows tests/cpp/tst_updaterows.cpp)
    target_include_directories(tst_updaterows PRIVATE src/core)
    target_compile_definitions(tst_updaterows PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_updaterows PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test)
    add_test(NAME updaterows COMMAND tst_updaterows)
    set_tests_properties(updaterows PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    if(NOT WIN32)
        add_executable(tst_appdir tests/cpp/tst_appdir.cpp)
        target_link_libraries(tst_appdir PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME appdir COMMAND tst_appdir)
    endif()

    if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        add_executable(tst_cgroupreclaim tests/cpp/tst_cgroupreclaim.cpp src/core/CgroupReclaim.h)
        target_include_directories(tst_cgroupreclaim PRIVATE src/core)
        target_link_libraries(tst_cgroupreclaim PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME cgroupreclaim COMMAND tst_cgroupreclaim)
    endif()
    add_executable(tst_browserregistry tests/cpp/tst_browserregistry.cpp src/core/BrowserRegistry.h)
    target_link_libraries(tst_browserregistry PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME browserregistry COMMAND tst_browserregistry)
    add_executable(tst_processstarts tests/cpp/tst_processstarts.cpp src/core/ProcessStarts.h)
    target_link_libraries(tst_processstarts PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME processstarts COMMAND tst_processstarts)
    add_executable(tst_hostenv tests/cpp/tst_hostenv.cpp)
    target_link_libraries(tst_hostenv PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME hostenv COMMAND tst_hostenv)
    add_executable(tst_proxyenv tests/cpp/tst_proxyenv.cpp src/core/NetProxy.cpp src/core/NetProxy.h)
    target_link_libraries(tst_proxyenv PRIVATE Qt6::Network Qt6::Test)
    if(WIN32)
        target_link_libraries(tst_proxyenv PRIVATE winhttp)
    endif()
    add_test(NAME proxyenv COMMAND tst_proxyenv)

    add_executable(tst_uiactivity tests/cpp/tst_uiactivity.cpp src/core/UiActivity.cpp)
    target_include_directories(tst_uiactivity PRIVATE src/core)
    target_link_libraries(tst_uiactivity PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME uiactivity COMMAND tst_uiactivity)
    set_tests_properties(uiactivity PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_videodeck tests/cpp/tst_videodeck.cpp src/audio/VideoDeck.cpp)
    target_include_directories(tst_videodeck PRIVATE src/audio)
    target_link_libraries(tst_videodeck PRIVATE Qt6::Core Qt6::Network Qt6::Test ${MELO_GST_LIB})
    add_test(NAME videodeck COMMAND tst_videodeck)

    add_executable(tst_avsync tests/cpp/tst_avsync.cpp src/audio/AvSync.cpp)
    target_include_directories(tst_avsync PRIVATE src/audio)
    target_link_libraries(tst_avsync PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME avsync COMMAND tst_avsync)

    add_executable(tst_syncmap tests/cpp/tst_syncmap.cpp src/audio/AvSync.cpp)
    target_include_directories(tst_syncmap PRIVATE src/audio)
    target_link_libraries(tst_syncmap PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME syncmap COMMAND tst_syncmap)

    add_executable(tst_loudnessmeter tests/cpp/tst_loudnessmeter.cpp src/audio/LoudnessMeter.cpp)
    target_include_directories(tst_loudnessmeter PRIVATE src/audio)
    target_link_libraries(tst_loudnessmeter PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME loudnessmeter COMMAND tst_loudnessmeter)

    add_executable(tst_leveling tests/cpp/tst_leveling.cpp src/audio/Leveling.h)
    target_include_directories(tst_leveling PRIVATE src/audio)
    target_link_libraries(tst_leveling PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME leveling COMMAND tst_leveling)

    add_executable(tst_parametriceq tests/cpp/tst_parametriceq.cpp src/audio/ParametricEq.cpp)
    target_include_directories(tst_parametriceq PRIVATE src/audio)
    target_link_libraries(tst_parametriceq PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME parametriceq COMMAND tst_parametriceq)

    add_executable(tst_autoeq tests/cpp/tst_autoeq.cpp src/audio/AutoEqLibrary.cpp src/audio/AutoEqList.cpp
                   src/audio/ParametricEq.cpp)
    target_include_directories(tst_autoeq PRIVATE src/audio)
    target_link_libraries(tst_autoeq PRIVATE Qt6::Gui Qt6::Test)
    qt_add_resources(tst_autoeq "tst_autoeq" PREFIX "/melo/autoeq" BASE resources/autoeq
                     FILES resources/autoeq/autoeq.tsv)
    add_test(NAME autoeq COMMAND tst_autoeq)
    set_tests_properties(autoeq PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/scripts/test_autoeq_import.py"
       AND EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/scripts/autoeq-import.py")
        add_test(NAME autoeq-import
                 COMMAND ${Python3_EXECUTABLE} "${CMAKE_CURRENT_SOURCE_DIR}/tests/scripts/test_autoeq_import.py")
        set_tests_properties(autoeq-import PROPERTIES ENVIRONMENT "MELO_BUILD=${CMAKE_CURRENT_BINARY_DIR}")
    endif()

    add_executable(tst_parametricstage tests/cpp/tst_parametricstage.cpp src/audio/ParametricStage.cpp)
    target_include_directories(tst_parametricstage PRIVATE src/audio)
    target_link_libraries(tst_parametricstage PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME parametricstage COMMAND tst_parametricstage)

    add_executable(tst_crossfeed tests/cpp/tst_crossfeed.cpp src/audio/Crossfeed.cpp)
    target_include_directories(tst_crossfeed PRIVATE src/audio)
    target_link_libraries(tst_crossfeed PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME crossfeed COMMAND tst_crossfeed)

    add_executable(tst_queuemodel tests/cpp/tst_queuemodel.cpp src/core/QueueModel.h src/core/Track.h)
    target_include_directories(tst_queuemodel PRIVATE src/core)
    target_link_libraries(tst_queuemodel PRIVATE Qt6::Core Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME queuemodel COMMAND tst_queuemodel)

    add_executable(tst_track tests/cpp/tst_track.cpp src/core/QueueModel.h src/core/SuggestionsModel.h src/core/Track.h)
    target_include_directories(tst_track PRIVATE src/core)
    target_link_libraries(tst_track PRIVATE Qt6::Core Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME track COMMAND tst_track)

    add_executable(tst_eqsync
        tests/cpp/tst_eqsync.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_eqsync PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_eqsync PRIVATE
        MELO_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_eqsync PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME eqsync COMMAND tst_eqsync)

    add_executable(tst_advancepolicy
        tests/cpp/tst_advancepolicy.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_advancepolicy PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_advancepolicy PRIVATE
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_advancepolicy PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME advancepolicy COMMAND tst_advancepolicy)

    add_executable(tst_playfailure
        tests/cpp/tst_playfailure.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_playfailure PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_playfailure PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-playfail-sidecar.mjs")
    target_link_libraries(tst_playfailure PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    melo_add_shards(playfailure tst_playfailure 2)

    add_executable(tst_videomap
        tests/cpp/tst_videomap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp
        src/core/PlayerState.h
        src/core/Track.h)
    target_include_directories(tst_videomap PRIVATE src/audio src/core src/vis)
    target_link_libraries(tst_videomap PRIVATE Qt6::Core Qt6::Qml Qt6::Network Qt6::Test ${MELO_GST_LIB})
    add_test(NAME videomap COMMAND tst_videomap)

    add_executable(tst_playcount tests/cpp/tst_playcount.cpp src/core/PlayCount.h)
    target_include_directories(tst_playcount PRIVATE src/core)
    target_link_libraries(tst_playcount PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME playcount COMMAND tst_playcount)

    add_executable(tst_historystore
        tests/cpp/tst_historystore.cpp
        src/core/HistoryStore.cpp
        src/core/HistoryStore.h
        src/core/LibraryStore.cpp
        src/core/LibraryStore.h
        src/core/JsonRowModel.h
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/RpcClient.cpp
        src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_historystore PRIVATE src/core src/rpc)
    target_compile_definitions(tst_historystore PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-history-sidecar.mjs")
    target_link_libraries(tst_historystore PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME historystore COMMAND tst_historystore)
    set_tests_properties(historystore PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_transitions
        tests/cpp/tst_transitions.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_transitions PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_transitions PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-playfail-sidecar.mjs")
    target_link_libraries(tst_transitions PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    qt_add_resources(tst_transitions "tst_transitions_autoeq" PREFIX "/melo/autoeq" BASE resources/autoeq
                     FILES resources/autoeq/autoeq.tsv)
    melo_add_shards(transitions tst_transitions 2)

    add_executable(tst_pcmhead tests/cpp/tst_pcmhead.cpp src/audio/PcmHead.h)
    target_include_directories(tst_pcmhead PRIVATE src/audio)
    target_link_libraries(tst_pcmhead PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME pcmhead COMMAND tst_pcmhead)

    add_executable(tst_queuechips
        tests/cpp/tst_queuechips.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_queuechips PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_queuechips PRIVATE
        MELO_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-chips-sidecar.mjs")
    target_link_libraries(tst_queuechips PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME queuechips COMMAND tst_queuechips)

    add_executable(tst_pluginstation
        tests/cpp/tst_pluginstation.cpp
        src/rpc/NetworkMetered.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_pluginstation PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_pluginstation PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-station-sidecar.mjs")
    target_link_libraries(tst_pluginstation PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME pluginstation COMMAND tst_pluginstation)

    add_executable(tst_plugintheme
        tests/cpp/tst_plugintheme.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/ThemeStore.cpp
        src/core/ThemeAssets.cpp src/core/PictureBake.cpp src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp
        src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp
        src/core/ThemeTree.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_plugintheme PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_plugintheme PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_plugintheme PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME plugintheme COMMAND tst_plugintheme)
    set_tests_properties(plugintheme PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    add_executable(tst_windowshape
        tests/cpp/tst_windowshape.cpp
        src/plugins/PluginWindowHost.cpp
        src/plugins/WindowShape.cpp
        src/plugins/PluginWindowHost.h
        src/plugins/PluginUiHost.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/core/WindowController.h
        ${MELO_WINDOWCTL}
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_windowshape PRIVATE
        src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_windowshape PRIVATE
        MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_windowshape PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network ${MELO_DBUS_LIB} Qt6::Test
        ZLIB::ZLIB ${MELO_GST_LIB})
    add_dependencies(tst_windowshape melo_plugin_imports)
    add_test(NAME windowshape COMMAND tst_windowshape)

    if(UNIX AND NOT APPLE)
        add_executable(tst_windowsnap
            tests/cpp/tst_windowsnap.cpp
            src/plugins/PluginWindowHost.cpp
            src/plugins/WindowShape.cpp
            src/plugins/PluginWindowHost.h
            src/plugins/PluginUiHost.cpp
            src/plugins/MeloUi.cpp
            src/plugins/MeloUi.h
            src/plugins/MeloUiArchives.cpp
            src/plugins/MeloUiArchives.h
            src/plugins/MeloUiQueueView.cpp
            src/plugins/MeloUiQueueView.h
            src/plugins/SkinArchive.cpp
            src/plugins/SkinImageProvider.cpp
            src/plugins/ZipReader.cpp
            src/core/PlayerState.h
            src/core/QueueModel.h
            src/core/SuggestionsModel.h
            src/core/Track.h
            src/core/PlaybackCoordinator.cpp
            src/core/AudioSettings.cpp
            src/audio/AvSync.cpp
            src/core/SettingsStore.cpp
            src/core/LogFile.cpp
            src/core/WindowController.h
            ${MELO_WINDOWCTL}
            src/rpc/SidecarService.cpp
            src/rpc/RpcClient.cpp
            src/rpc/SidecarProcess.cpp
            src/rpc/NodeBootstrap.cpp
            src/audio/AudioEngine.cpp
            src/audio/ParametricStage.cpp
            src/audio/ParametricEq.cpp
            src/audio/AutoEqLibrary.cpp
            src/audio/Crossfeed.cpp
            src/audio/SourceDeck.cpp
            src/audio/LoudnessMeter.cpp
            src/audio/VideoDeck.cpp
            src/vis/SpectrumSource.cpp)
        target_include_directories(tst_windowsnap PRIVATE
            src/plugins src/core src/rpc src/audio src/vis)
        target_compile_definitions(tst_windowsnap PRIVATE
            MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
            MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
            MELO_TEST_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures"
            MELO_REPO_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_windowsnap PRIVATE
            Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network ${MELO_DBUS_LIB} Qt6::Test
            ZLIB::ZLIB ${MELO_GST_LIB})
        add_dependencies(tst_windowsnap melo_plugin_imports)
        add_test(NAME windowsnap COMMAND tst_windowsnap)
    endif()

    add_executable(tst_pluginwindowshub
        tests/cpp/tst_pluginwindowshub.cpp
        src/plugins/PluginWindowsHub.cpp
        src/plugins/PluginWindowsHub.h
        src/plugins/PluginWindowHost.cpp
        src/plugins/WindowShape.cpp
        src/plugins/PluginWindowHost.h
        src/plugins/PluginUiHost.cpp
        src/plugins/MeloUi.cpp
        src/plugins/MeloUi.h
        src/plugins/MeloUiArchives.cpp
        src/plugins/MeloUiArchives.h
        src/plugins/MeloUiQueueView.cpp
        src/plugins/MeloUiQueueView.h
        src/plugins/SkinArchive.cpp
        src/plugins/SkinImageProvider.cpp
        src/plugins/ZipReader.cpp
        src/core/PlayerState.h
        src/core/QueueModel.h
        src/core/SuggestionsModel.h
        src/core/Track.h
        src/core/PlaybackCoordinator.cpp
        src/core/AudioSettings.cpp
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/core/WindowController.h
        ${MELO_WINDOWCTL}
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/ParametricStage.cpp
        src/audio/ParametricEq.cpp
        src/audio/AutoEqLibrary.cpp
        src/audio/Crossfeed.cpp
        src/audio/SourceDeck.cpp
        src/audio/LoudnessMeter.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_pluginwindowshub PRIVATE
        src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_pluginwindowshub PRIVATE
        MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_pluginwindowshub PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network ${MELO_DBUS_LIB} Qt6::Test
        ZLIB::ZLIB ${MELO_GST_LIB})
    add_dependencies(tst_pluginwindowshub melo_plugin_imports)
    add_test(NAME pluginwindowshub COMMAND tst_pluginwindowshub)

    add_executable(tst_commandmap
        tests/cpp/tst_commandmap.cpp
        src/plugins/CommandMap.cpp
        src/plugins/CommandMap.h)
    target_include_directories(tst_commandmap PRIVATE src/plugins)
    target_link_libraries(tst_commandmap PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME commandmap COMMAND tst_commandmap)

    add_executable(tst_barbuttons
        tests/cpp/tst_barbuttons.cpp
        src/plugins/BarButtons.cpp
        src/plugins/BarButtons.h)
    target_include_directories(tst_barbuttons PRIVATE src/plugins)
    target_compile_definitions(tst_barbuttons PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_barbuttons PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME barbuttons COMMAND tst_barbuttons)

    add_executable(tst_slotmap
        tests/cpp/tst_slotmap.cpp
        src/plugins/SlotMap.cpp
        src/plugins/SlotMap.h
        src/plugins/Occupancy.cpp
        src/plugins/Occupancy.h)
    target_include_directories(tst_slotmap PRIVATE src/plugins)
    target_link_libraries(tst_slotmap PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME slotmap COMMAND tst_slotmap)

    add_executable(tst_occupancy
        tests/cpp/tst_occupancy.cpp
        src/plugins/Occupancy.cpp
        src/plugins/Occupancy.h)
    target_include_directories(tst_occupancy PRIVATE src/plugins)
    target_link_libraries(tst_occupancy PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME occupancy COMMAND tst_occupancy)

    add_executable(tst_visualizersafe
        tests/cpp/tst_visualizersafe.cpp)
    target_include_directories(tst_visualizersafe PRIVATE src/vis)
    target_link_libraries(tst_visualizersafe PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME visualizersafe COMMAND tst_visualizersafe)

    add_executable(tst_interceptmap
        tests/cpp/tst_interceptmap.cpp
        src/plugins/InterceptMap.cpp
        src/plugins/InterceptMap.h
        src/plugins/Occupancy.cpp
        src/plugins/Occupancy.h)
    target_include_directories(tst_interceptmap PRIVATE src/plugins)
    target_link_libraries(tst_interceptmap PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME interceptmap COMMAND tst_interceptmap)

    if(TARGET tst_plugincontainment)
        set_tests_properties(plugincontainment PROPERTIES TIMEOUT 60)
    endif()
    set_tests_properties(jsonrowmodel      PROPERTIES TIMEOUT 30)
    set_tests_properties(portalfilter      PROPERTIES TIMEOUT 30)
    set_tests_properties(fileurl           PROPERTIES TIMEOUT 30)
    set_tests_properties(paths             PROPERTIES TIMEOUT 30)
    set_tests_properties(queueview         PROPERTIES TIMEOUT 30)
    set_tests_properties(spectrumarbiter   PROPERTIES TIMEOUT 30)
    set_tests_properties(windowshape       PROPERTIES TIMEOUT 60)
    if(TARGET tst_windowsnap)
        set_tests_properties(windowsnap        PROPERTIES TIMEOUT 60)
    endif()
    set_tests_properties(pluginwindowshub  PROPERTIES TIMEOUT 30)
    set_tests_properties(commandmap        PROPERTIES TIMEOUT 30)
    set_tests_properties(interceptmap      PROPERTIES TIMEOUT 30)
    get_property(_melo_tests DIRECTORY PROPERTY TESTS)
    list(FILTER _melo_tests INCLUDE REGEX "^audioengine")
    if(WIN32)
        set_tests_properties(${_melo_tests} PROPERTIES TIMEOUT 600)
    else()
        set_tests_properties(${_melo_tests} PROPERTIES TIMEOUT 180)
    endif()
    set_tests_properties(eqsync            PROPERTIES TIMEOUT 120)
    set_tests_properties(advancepolicy     PROPERTIES TIMEOUT 120)
endif()

include(tests/local.cmake OPTIONAL)

get_property(_melo_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
foreach(_t IN LISTS _melo_targets)
    get_target_property(_type ${_t} TYPE)
    if(_t MATCHES "^tst_" AND _type STREQUAL "EXECUTABLE")
        target_link_libraries(${_t} PRIVATE melo_pluginguard)
        get_target_property(_srcs ${_t} SOURCES)
        if("src/plugins/ZipWriter.cpp" IN_LIST _srcs)
            target_link_libraries(${_t} PRIVATE ZLIB::ZLIB)
        endif()
    endif()
endforeach()

get_property(_melo_tests DIRECTORY PROPERTY TESTS)
foreach(_t IN LISTS _melo_tests)
    set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT "MELO_FAKE_SINK=1;MELO_STARTUP_SOUND=0")
endforeach()

if(WIN32)
    get_property(_melo_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
    foreach(_t IN LISTS _melo_targets)
        get_target_property(_src ${_t} SOURCES)
        if(_src MATCHES "src/rpc/SidecarService\\.cpp" AND NOT _src MATCHES "ProcessStarts_win\\.cpp")
            target_sources(${_t} PRIVATE src/core/BrowserRegistry_win.cpp src/core/ProcessStarts_win.cpp)
        endif()
    endforeach()
endif()

if(NOT WIN32)
    get_property(_melo_tests DIRECTORY PROPERTY TESTS)
    foreach(_t IN LISTS _melo_tests)
        get_test_property(${_t} ENVIRONMENT _melo_env)
        if(NOT _melo_env MATCHES "QT_QPA_PLATFORM=")
            set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        endif()
    endforeach()
endif()

if(UNIX AND NOT APPLE AND Qt6_VERSION VERSION_GREATER_EQUAL 6.12 AND Qt6_VERSION VERSION_LESS 6.13)
    find_package(X11 QUIET)
    find_package(Qt6 QUIET COMPONENTS CorePrivate GuiPrivate)
    if(X11_FOUND AND TARGET Qt6::GuiPrivate AND TARGET Qt6::CorePrivate)
        set(MELO_TEST_PLUGIN_DIR ${CMAKE_BINARY_DIR}/test-plugins)
        add_subdirectory(tests/offscreen-plugin)
        get_property(_melo_tests DIRECTORY PROPERTY TESTS)
        foreach(_t IN LISTS _melo_tests)
            get_test_property(${_t} ENVIRONMENT _melo_env)
            if(_melo_env MATCHES "QT_QPA_PLATFORM=offscreen")
                set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT "QT_PLUGIN_PATH=${MELO_TEST_PLUGIN_DIR}")
            endif()
        endforeach()
    endif()
endif()

if(UNIX AND NOT APPLE AND DEFINED ENV{HOME})
    set(MELO_TEST_HOME ${CMAKE_BINARY_DIR}/test-home)
    file(MAKE_DIRECTORY ${MELO_TEST_HOME}/.config ${MELO_TEST_HOME}/.local/share ${MELO_TEST_HOME}/.local/state)
    foreach(_f .fonts .local/share/fonts .config/fontconfig)
        if(EXISTS "$ENV{HOME}/${_f}" AND NOT EXISTS "${MELO_TEST_HOME}/${_f}")
            file(CREATE_LINK "$ENV{HOME}/${_f}" "${MELO_TEST_HOME}/${_f}" SYMBOLIC)
        endif()
    endforeach()
    add_test(NAME testhome COMMAND sh -c "[ \"$HOME\" != \"$MELO_TEST_REAL_HOME\" ] && [ ! -e \"$HOME/.mozilla\" ] && [ \"$MELO_KEYRING\" = off ]")
    get_property(_melo_tests DIRECTORY PROPERTY TESTS)
    foreach(_t IN LISTS _melo_tests)
        get_test_property(${_t} ENVIRONMENT _melo_env)
        set(_melo_add MELO_TEST=1 "MELO_TEST_REAL_HOME=$ENV{HOME}")
        foreach(_v HOME=${MELO_TEST_HOME} XDG_CONFIG_HOME=${MELO_TEST_HOME}/.config MELO_KEYRING=off
                   XDG_DATA_HOME=${MELO_TEST_HOME}/.local/share XDG_STATE_HOME=${MELO_TEST_HOME}/.local/state)
            string(REGEX MATCH "^[A-Z_]+" _k "${_v}")
            if(NOT _melo_env MATCHES "(^|;)${_k}=")
                list(APPEND _melo_add "${_v}")
            endif()
        endforeach()
        set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT ${_melo_add})
    endforeach()
endif()

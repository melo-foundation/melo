cmake_minimum_required(VERSION 3.21)
project(melo VERSION 0.5.2 LANGUAGES C CXX)   # C: generated wayland protocol code

# the build date: SOURCE_DATE_EPOCH, else the commit's (the nightly's update check compares it), else now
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
file(CONFIGURE OUTPUT "${CMAKE_BINARY_DIR}/generated/MeloBuild.h"
     CONTENT "#pragma once\n#define MELO_BUILD_EPOCH ${MELO_BUILD_EPOCH}LL\n")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The tree already builds clean under both; this keeps it that way. Not
# -Werror: melo is built by strangers on compilers we have never seen, and a
# new compiler's new warning should not be the reason someone can't build it.
if(NOT MSVC)
  add_compile_options(-Wall -Wextra)
endif()
if(MSVC)
  # UTF-8 source literals; M_PI from <cmath>; no min/max macros from <windows.h>
  add_compile_options(/utf-8)
  add_compile_definitions(_USE_MATH_DEFINES NOMINMAX)
endif()

# 6.5 is the minimum: QtQuick.Effects (MultiEffect) and
# QStyleHints::colorSchemeChanged both landed in 6.5 and have no fallback here.
# CI and the release builds use 6.12.0.
find_package(Qt6 6.5 REQUIRED COMPONENTS Core Gui Quick OpenGL Network)
# D-Bus carries MPRIS, the XDG file portal and the KWin scripts: Linux only
if(UNIX AND NOT APPLE)
    find_package(Qt6 REQUIRED COMPONENTS DBus)
    set(MELO_DBUS_LIB Qt6::DBus)
else()
    set(MELO_DBUS_LIB "")
endif()
# QuickPrivate exposes needsChildWindowStackingOrderUpdate, which arms Qt's
# whole-tree walk for QQuickWindowContainers (StackingWalkSuppressor, main.cpp):
# skipping it is 2.8x fewer late frames per pixel scrolled. Optional.
find_package(Qt6 COMPONENTS QuickPrivate QUIET)
if(NOT TARGET Qt6::QuickPrivate)
    message(WARNING "Qt6::QuickPrivate not found -- building without the "
                    "child-window stacking fix; scrolling will be slower. "
                    "Install the Qt Quick private headers to enable it.")
endif()
# QmlPrivate lets melo's sidecar calls refuse plugin JS (PluginJsGuard.h).
# Required for a release (static Qt) build.
find_package(Qt6 COMPONENTS QmlPrivate QUIET)
if(NOT TARGET Qt6::QmlPrivate AND MELO_STATIC_QT)
    message(FATAL_ERROR "Qt6::QmlPrivate not found: a release build needs the plugin call guard "
                        "(PluginJsGuard.h). Install the Qt QML private headers.")
elseif(NOT TARGET Qt6::QmlPrivate)
    message(WARNING "Qt6::QmlPrivate not found -- building without the plugin "
                    "call guard; UI plugins can reach melo's sidecar calls. "
                    "Install the Qt QML private headers to enable it.")
endif()
# The RHI (rhi/qrhi.h, video planes) and the per-window wl_surface (native
# blur) need Qt6::GuiPrivate. Debian/Ubuntu ship its config in qt6-base-dev
# and the headers in qt6-base-private-dev, so the target can name a missing
# directory and fail only at generate time: judge the headers directly.
find_package(Qt6 COMPONENTS GuiPrivate QUIET)
set(MELO_GUI_PRIVATE_USABLE OFF)
if(TARGET Qt6::GuiPrivate)
    set(MELO_GUI_PRIVATE_USABLE ON)
    get_target_property(_melo_qtgp_inc Qt6::GuiPrivate INTERFACE_INCLUDE_DIRECTORIES)
    foreach(_melo_d IN LISTS _melo_qtgp_inc)
        # generator expressions are not ours to resolve; only judge plain paths
        if(NOT _melo_d MATCHES "\\$<" AND NOT EXISTS "${_melo_d}")
            set(MELO_GUI_PRIVATE_USABLE OFF)
            message(STATUS "melo: Qt6::GuiPrivate is declared but ${_melo_d} is missing "
                           "— install the Qt 6 private headers (Debian/Ubuntu: "
                           "qt6-base-private-dev, Fedora: qt6-qtbase-private-devel) "
                           "for native blur and GPU video planes; falling back")
        endif()
    endforeach()
endif()
# Qt's signal-spy hook (QtCore/private/qobject_p.h) tells a drop outside every window
# from Esc on Wayland (DragOutcome); without the header that reads as Esc.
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

    # Vendored, patched projectM 4 (scripts/setup-vendor.sh). Required — no v3 fallback.
    # A fresh checkout has none, so configure builds it once; CI runs the script
    # itself first (with --static) and this then finds the result and skips.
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
    # libdir differs by distro: lib64 (Fedora) vs lib (Debian/Ubuntu CI)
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
    # Build RPATH only: an install RPATH would point an installed melo back
    # into this checkout. install(TARGETS melo) puts the libraries beside the
    # binary, where $ORIGIN finds them. Vendored archives (setup-vendor.sh
    # --static, CI) link the --static closure so dead visualizer code drops out.
    set(MELO_PM_STATIC OFF)
    if(EXISTS "${PM4_LIBDIR}/libprojectM-4.a")
        set(MELO_PM_STATIC ON)
        message(STATUS "melo: projectM STATIC (${PM4_LIBDIR})")
    endif()

    pkg_check_modules(GST REQUIRED IMPORTED_TARGET
        gstreamer-1.0 gstreamer-app-1.0 gstreamer-audio-1.0 gstreamer-video-1.0)
    set(MELO_GST_LIB PkgConfig::GST)

    # Volume changes fade on PipeWire (src/audio/PipeWireVolume.h): its headers at build
    # time, libpipewire loaded at run time, so a system without it plays without fades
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

    # Blur spoken natively (protocols/, src/core/WaylandBlur.h): ext-background-
    # effect-v1, and KWin's blur/contrast for KWin 6.6 and older. Needs the
    # QtGui private headers; falls back to KF6 WindowSystem without them.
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
        # xdg-shell: the header alone. show_window_menu creates no object, so
        # its inline stub never touches xdg_toplevel_interface, and QtWayland
        # already defines that symbol (a second definition breaks a static link).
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

    # X11 clients of KWin (src/core/X11Effects.h): the blur-behind window
    # property and input-only shapes. Qt's xcb plugin loads the same libraries.
    pkg_check_modules(XCB IMPORTED_TARGET xcb xcb-shape xcb-present xcb-sync)
    if(XCB_FOUND)
        set(MELO_X11 ON)
        message(STATUS "melo: X11 blur and input shapes via xcb")
    else()
        message(STATUS "melo: no xcb/xcb-shape headers — no glass blur on X11 without KF6")
    endif()

    if(MELO_PM_STATIC)
        # imported target for INCLUDE dirs; --static closure appended for
        # the archives' private deps (GL, stdc++ ...)
        set(MELO_PM_LIBS PkgConfig::PROJECTM ${PROJECTM_STATIC_LDFLAGS})
    else()
        set(MELO_PM_LIBS PkgConfig::PROJECTM)
    endif()
    set(MELO_MEDIA_LIBS ${MELO_PM_LIBS} ${MELO_GST_LIB})
endif()

if(WIN32)
    # GStreamer: the official MSVC installer's pkg-config. projectM: scripts/setup-vendor-win.ps1
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(GST REQUIRED IMPORTED_TARGET
        gstreamer-1.0 gstreamer-app-1.0 gstreamer-audio-1.0 gstreamer-pbutils-1.0 gstreamer-video-1.0)
    set(MELO_GST_LIB PkgConfig::GST)
    list(APPEND CMAKE_PREFIX_PATH "${CMAKE_CURRENT_SOURCE_DIR}/vendor/projectm4")
    # two CMake packages, targets namespaced libprojectM::
    find_package(projectM4 CONFIG REQUIRED)
    find_package(projectM4Playlist CONFIG REQUIRED)
    set(MELO_PM_LIBS libprojectM::projectM libprojectM::playlist)
    # vcpkg's glew32.dll, the one projectM uses: melo calls glewInit for it (ProjectMWrapper.cpp)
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

set(MELO_SOURCES
    src/main.cpp
    src/audio/AudioDevices.cpp
    src/audio/AudioEngine.cpp
    src/audio/GstCheck.cpp
    src/audio/SourceDeck.cpp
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
    src/media/MediaFilter.cpp
    src/media/ThumbImageProvider.h
    src/core/PlaybackCoordinator.cpp
    src/audio/AvSync.cpp
    src/core/SettingsStore.cpp
    src/core/LogFile.cpp
    src/core/ThemeStore.cpp
    src/core/ThemeAssets.cpp src/core/PictureBake.cpp
    src/core/ThemeAssets.h
    src/core/ThemeFormat.cpp src/core/ThemePresets.cpp src/core/ThemeMigration.cpp src/core/LegacyThemes.cpp src/core/ThemeTree.cpp
    src/core/LibraryStore.cpp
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
    src/core/QueueModel.h
    src/core/SuggestionsModel.h
    src/rpc/SidecarProcess.cpp
    src/rpc/NodeBootstrap.cpp
    src/rpc/NodeBootstrap.h
    src/rpc/RpcClient.cpp
    src/rpc/SidecarService.cpp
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
    src/plugins/SkinArchive.cpp
    src/plugins/SkinArchive.h
    src/plugins/SkinImageProvider.cpp
    src/plugins/SkinImageProvider.h
)
if(WIN32)
    # melo.dll in app\ beside the libraries it loads; melo.exe on top runs it
    # in-process (src/exe_win.cpp), so the package's top level is melo.exe + app\
    qt_add_library(melo SHARED ${MELO_SOURCES})
    target_compile_definitions(melo PRIVATE MELO_APP_DLL)
    add_executable(melo_exe WIN32 src/exe_win.cpp resources/melo.rc resources/melo.manifest)
    # PDB_NAME: melo.dll's would collide; static CRT: nothing to find before app\ is searched
    set_target_properties(melo_exe PROPERTIES OUTPUT_NAME melo PDB_NAME melo_exe
                          MSVC_RUNTIME_LIBRARY MultiThreaded)
    add_dependencies(melo_exe melo)
    set(MELO_EXE_TARGET melo_exe)
    if(MSVC)
        # PDBs for crash dumps: /Zi changes no code; /OPT:REF,ICF keep the release layout /DEBUG would drop
        foreach(t melo melo_exe)
            target_compile_options(${t} PRIVATE $<$<CONFIG:Release>:/Zi /FS>)
            target_link_options(${t} PRIVATE $<$<CONFIG:Release>:/DEBUG /OPT:REF /OPT:ICF /INCREMENTAL:NO>)
        endforeach()
    endif()
else()
    qt_add_executable(melo ${MELO_SOURCES})
    set(MELO_EXE_TARGET melo)
endif()
if(NOT WIN32)
    # the AppImage updater: flock, POSIX file calls
    target_sources(melo PRIVATE src/core/Zsync.cpp src/core/ZsyncJob.cpp src/core/AppImageUpdater.cpp
                                src/core/DesktopEntry.cpp)
    # the applications-menu entry an AppImage writes
    qt_add_resources(melo "melo_desktop_entry" PREFIX "/melo/desktop" BASE resources
                     FILES resources/melo.desktop resources/melo.png)
endif()
qt_add_resources(melo "melo_sounds" PREFIX "/melo/sounds" BASE resources/sounds
                 FILES resources/sounds/startup.mp3)
if(WIN32)
    # PortalDialog.h listed: AUTOMOC pairs a header only with a same-name source
    target_sources(melo PRIVATE src/core/PortalDialog.h src/core/PortalDialog_win.cpp src/core/PortalFilter.h src/core/PortalParent.h)
    target_sources(melo PRIVATE src/core/CrashLog_win.cpp src/core/CrashLog_win.h)
    target_sources(melo PRIVATE src/core/SmtcService_win.cpp src/core/SmtcService_win.h)
    target_sources(melo PRIVATE src/core/ReleaseCheck.cpp src/core/ReleaseCheck.h)
    target_link_libraries(melo PRIVATE ole32 shell32 runtimeobject)
else()
    target_sources(melo PRIVATE src/core/MprisService.cpp src/core/PortalDialog.cpp src/core/PortalParent.h)
endif()

target_include_directories(melo PRIVATE src/audio src/vis src/rpc src/core src/plugins src/ui src/media)
if(TARGET Qt6::QuickPrivate)
    target_compile_definitions(melo PRIVATE MELO_HAVE_QUICK_PRIVATE)
endif()
if(MELO_SIGNAL_SPY)
    target_link_libraries(melo PRIVATE Qt6::CorePrivate)
    target_compile_definitions(melo PRIVATE MELO_HAVE_SIGNAL_SPY)
endif()
# One registry of plugin engines per binary: melo and every test link this.
add_library(melo_pluginguard STATIC src/plugins/PluginJsGuard.cpp src/plugins/PluginJsGuard.h)
target_link_libraries(melo_pluginguard PUBLIC Qt6::Qml)
if(TARGET Qt6::QmlPrivate)
    target_link_libraries(melo_pluginguard PRIVATE Qt6::QmlPrivate)
    target_compile_definitions(melo_pluginguard PUBLIC MELO_HAVE_QML_PRIVATE)
    message(STATUS "melo: plugin call guard ON")
endif()
target_link_libraries(melo PRIVATE melo_pluginguard)
# The visualiser's presets. Fetched once when absent. Without them melo still
# builds and runs, the visualiser has nothing to show, and tst_visualizer skips.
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

# The silence scan's ffmpeg: a 1.6 MB build of only what the scan uses
# (scripts/build-ffmpeg.sh). Installed beside melo. If it cannot be built,
# melo falls back to an ffmpeg on PATH, and without one skips no silence.
if(WIN32)
    set(MELO_FFMPEG "${CMAKE_CURRENT_SOURCE_DIR}/vendor/ffmpeg/bin/ffmpeg.exe")
else()
    set(MELO_FFMPEG "${CMAKE_CURRENT_SOURCE_DIR}/vendor/ffmpeg/bin/ffmpeg")
endif()
# fpcalc (AcoustID) is built beside it by the same script
get_filename_component(MELO_FFMPEG_BIN "${MELO_FFMPEG}" DIRECTORY)
if(UNIX AND NOT APPLE AND (NOT EXISTS "${MELO_FFMPEG}" OR NOT EXISTS "${MELO_FFMPEG_BIN}/fpcalc"))
    message(STATUS "melo: building the silence scan's ffmpeg (first configure only)")
    execute_process(COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/scripts/build-ffmpeg.sh"
                    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
                    OUTPUT_QUIET
                    RESULT_VARIABLE MELO_FFMPEG_RC)
    if(NOT MELO_FFMPEG_RC EQUAL 0)
        message(WARNING "could not build ffmpeg (exit ${MELO_FFMPEG_RC}); silence skipping "
                        "will need ffmpeg on PATH. Retry: scripts/build-ffmpeg.sh")
    endif()
endif()

# The Node sidecar is part of the build. pnpm installs its dependencies and
# bundles it into sidecar/dist, which melo runs from there in a dev build and
# installs from. Rebuilt when its sources or lockfile change.
find_program(MELO_PNPM NAMES pnpm pnpm.cmd)
if(NOT MELO_PNPM)
    message(FATAL_ERROR "pnpm not found. Install it: npm install -g pnpm")
endif()
# a tree with src/dev builds the sidecar's test switches in; a release tree has none
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/src/dev/dev.cmake")
    set(MELO_SIDECAR_BUILD build:dev)
else()
    set(MELO_SIDECAR_BUILD build)
endif()
file(GLOB_RECURSE MELO_SIDECAR_SRC CONFIGURE_DEPENDS
     "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/src/*.ts")
list(FILTER MELO_SIDECAR_SRC EXCLUDE REGEX "\\.test\\.ts$")
set(MELO_SIDECAR_OUT
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-plugin-host.mjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-potoken.mjs")
add_custom_command(
    OUTPUT ${MELO_SIDECAR_OUT}
    # confirmModulesPurge=false: when pnpm wants to rebuild node_modules it
    # asks first, and with no terminal it aborts the build instead
    COMMAND "${MELO_PNPM}" install --frozen-lockfile --config.confirmModulesPurge=false
    COMMAND "${MELO_PNPM}" run ${MELO_SIDECAR_BUILD}
    WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/sidecar"
    DEPENDS ${MELO_SIDECAR_SRC}
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/build.mjs"
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/package.json"
            "${CMAKE_CURRENT_SOURCE_DIR}/sidecar/pnpm-lock.yaml"
    COMMENT "Building the sidecar"
    VERBATIM)
add_custom_target(melo_sidecar ALL DEPENDS ${MELO_SIDECAR_OUT})
add_dependencies(melo melo_sidecar)

# The plugin sandbox launcher: every plugin process starts inside it on Linux and Windows.
if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64)$")
    add_executable(melo-plugin-box src/plugin-box/melo-plugin-box.c)
    target_compile_options(melo-plugin-box PRIVATE -Wall -Wextra)
    add_dependencies(melo melo-plugin-box)
    target_compile_definitions(melo PRIVATE MELO_DEV_PLUGIN_BOX="$<TARGET_FILE:melo-plugin-box>")
    install(TARGETS melo-plugin-box RUNTIME DESTINATION libexec/melo)
elseif(WIN32)
    # Windows: an AppContainer with no capabilities around the plugin's node.exe
    add_executable(melo-plugin-box src/plugin-box/melo-plugin-box-win.c)
    target_compile_definitions(melo-plugin-box PRIVATE UNICODE _UNICODE)
    target_link_libraries(melo-plugin-box PRIVATE userenv advapi32 shell32 ole32 uuid)
    set_target_properties(melo-plugin-box PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded)
    add_dependencies(melo_exe melo-plugin-box)   # the package job builds melo_exe only
    target_compile_definitions(melo PRIVATE MELO_DEV_PLUGIN_BOX="$<TARGET_FILE:melo-plugin-box>")
endif()

target_compile_definitions(melo PRIVATE
    USE_PROJECTM4
    MELO_DEV_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
    MELO_DEV_PRESET_DIR="${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets"
    MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
    MELO_DEV_FFMPEG="${MELO_FFMPEG}"
    MELO_VERSION="${PROJECT_VERSION}"
)
target_include_directories(melo PRIVATE "${CMAKE_BINARY_DIR}/generated")

# --- curated QML import directory for plugin engines ---
# Plugin QML resolves imports ONLY from here. See "What containment does not
# stop" in docs/plugins.md.
get_target_property(_melo_qmake Qt6::qmake IMPORTED_LOCATION)
execute_process(COMMAND ${_melo_qmake} -query QT_INSTALL_QML
                OUTPUT_VARIABLE MELO_QT_QML_DIR
                RESULT_VARIABLE _melo_qmake_result
                ERROR_VARIABLE _melo_qmake_stderr
                OUTPUT_STRIP_TRAILING_WHITESPACE)
# Diagnose a failed query HERE. Unchecked it yields an empty QT_QML_DIR, the
# generator makes dangling links, and the build dies on the qmldir assert
# pointing at an entirely wrong cause.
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
    # Video planes: the decoder's NV12/I420 go up as R8/RG8 textures and a
    # fragment shader converts (src/vis/VideoPlanes.cpp). Needs the public RHI, 6.6.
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

# Static Qt: QML loads from the filesystem, so the engine cannot discover QML
# modules at runtime; scan the sources and import their static plugins. Qt's
# finalization auto-imports only the default platform plugin (xcb), so the
# wayland chain is imported here or KWin blur is lost. offscreen: smoke runs.
option(MELO_STATIC_QT "Building against a static Qt" OFF)
if(MELO_STATIC_QT)
    # Plugin engines take their import path from the RESOURCE tree in this
    # build; there is no directory of modules to point at. See PluginImportDir.h.
    target_compile_definitions(melo PRIVATE MELO_QT_STATIC=1)
    qt_import_qml_plugins(melo PATH_TO_SCAN ${CMAKE_CURRENT_SOURCE_DIR}/src/qml)
    # QWebpPlugin: finalization does NOT import qtimageformats' plugins —
    # without it YouTube's webp thumbnails render blank in packaged builds
    if(WIN32)
        # QSvgPlugin: shape images may be SVG (ShapeEditor.qml)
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
    # formats melo never decodes; tiff alone drags libtiff+libjpeg+libwebp
    # shared libs into the AppDir
    foreach(p QTiffPlugin QTgaPlugin QICNSPlugin QWbmpPlugin)
        if(TARGET Qt6::${p})
            qt_import_plugins(melo EXCLUDE Qt6::${p})
        endif()
    endforeach()
    # Qt's static archives are compiled -ffunction-sections for gc, but that
    # only reaches Qt's INTERNAL targets — melo's own link must opt in
    if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" OR CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        target_compile_options(melo PRIVATE -ffunction-sections -fdata-sections)
        target_link_options(melo PRIVATE -Wl,--gc-sections)
    endif()
    # Qt built -ltcg emits slim LTO objects: the final link MUST run -flto
    # (and melo's own objects join the whole-program optimisation). The
    # Windows Qt is built without -ltcg (windows.yml): /Gy + /OPT:REF trim it.
    include(CheckIPOSupported)
    check_ipo_supported(RESULT melo_ipo)
    if(melo_ipo AND NOT MSVC)
        set_property(TARGET melo PROPERTY INTERPROCEDURAL_OPTIMIZATION ON)
    endif()
endif()
if(WIN32)
    target_link_libraries(melo PRIVATE user32 dwmapi advapi32)
    # melo_exe: WIN32 (no console window), the icon, and the manifest lifting the
    # 260-character path limit
endif()

# --- fonts ---
# The default family has to BE there. Shipped alongside the binary, and read
# from the source tree when running from the build directory.
target_compile_definitions(melo PRIVATE
    MELO_FONT_DIR="${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts")
# --- install ---
# Exe-relative, matching what the packages already assemble: the binary at
# libexec/melo/, its QML, presets and fonts beside it, and a wrapper on PATH.
# Windows packages come from scripts/deploy-win.ps1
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
install(FILES resources/melo.png DESTINATION share/icons/hicolor/512x512/apps)
install(FILES resources/melo.svg DESTINATION share/icons/hicolor/scalable/apps)
install(FILES resources/io.github.melo_foundation.melo.metainfo.xml DESTINATION share/metainfo)
install(FILES LICENSE THIRD-PARTY.md DESTINATION share/doc/melo)
install(DIRECTORY LICENSES/ DESTINATION share/doc/melo/LICENSES)
# melo lives at libexec/melo/melo beside its tree; this wrapper is what the user
# and the .desktop file run. file(GENERATE), because install(CODE) ignores
# DESTDIR. Resolved relative to itself since `cmake --install --prefix` can
# override CMAKE_INSTALL_PREFIX.
file(GENERATE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/melo-launcher"
     CONTENT "#!/bin/sh\nhere=$(cd \"$(dirname \"$(readlink -f \"$0\")\")\" && pwd)\nexec \"$here/../libexec/melo/melo\" \"$@\"\n")
install(PROGRAMS "${CMAKE_CURRENT_BINARY_DIR}/melo-launcher"
        DESTINATION bin RENAME melo)

# --- shaders ---
# The QML is loaded from the filesystem, not a qrc, so the compiled shader has
# to sit next to the QML that names it. Generated, never edited, gitignored.
find_program(MELO_QSB NAMES qsb qsb-qt6
             HINTS "${QT6_INSTALL_PREFIX}/bin" /usr/lib64/qt6/bin /usr/lib/qt6/bin)
# Required: without qsb the blend and window-shape shaders are never generated
# and melo builds without layer blending or window shapes.
if(NOT MELO_QSB)
    message(FATAL_ERROR "qsb (Qt Shader Tools) not found. Install qt6-qtshadertools-devel "
                        "(Fedora) or qt6-shadertools-dev (Debian, Ubuntu).")
endif()
# Windows: HLSL is stored as DXBC compiled here by fxc (qsb -c); HLSL source would
# be compiled at run time, 4.6 s for styled.frag.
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
    # qsb runs fxc from PATH; env --modify needs CMake 3.25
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
    # the image shader again with a picture's drive, for driven layers only
    add_custom_command(
        OUTPUT ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb
        COMMAND ${MELO_QSB_CMD} --glsl "300es,120,150" ${MELO_QSB_HLSL} --msl 12 -DDRIVE
                -o ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb
                ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagefill.frag
        DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagefill.frag
        COMMENT "qsb imagedrive.frag")
    list(APPEND MELO_HALO_QSB ${CMAKE_CURRENT_SOURCE_DIR}/src/qml/components/imagedrive.frag.qsb)
    # a ShaderEffect's own vertex stage: -b, the batchable variant the renderer needs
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
    # BlendItem's material shaders are compiled into the binary rather than
    # dropped beside the QML: a C++ material resolves them by path at render
    # time, and a path into the QML directory would make the scene graph
    # depend on where the QML happens to live.
    set(MELO_BLEND_QSB "")
    foreach(stage vert frag)
        # -b on the vertex stage only: the batch renderer rewrites the vertex
        # shader for z ordering and needs a batchable variant. Without it every
        # BlendRect draws nothing ("No rewriter-inserted attribute found").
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
    # The video planes' material, same resource prefix; the vertex stage needs -b,
    # the batchable variant the scene graph requires.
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

# the media filter's GLSL, which the visualizer compiles at run time (VisualizerItem.cpp)
qt_add_resources(melo "melo_media_filter" PREFIX "/melo/shaders" BASE src/vis/shaders
    FILES src/vis/shaders/mediafilter.glsl)

# --- unit tests (built only when Qt6Test is present) ---
find_package(Qt6 COMPONENTS Test QUIET)
if(Qt6Test_FOUND)
    enable_testing()
    # <name>-<i>of<count>: every count-th test function from the i-th, so ctest
    # runs a suite's slow real-time cases side by side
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
    # A theme key QML writes but ThemeStore does not allow is a control that
    # silently never latches. Compare the two files.
    add_executable(tst_themekeys tests/cpp/tst_themekeys.cpp)
    target_compile_definitions(tst_themekeys PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_themekeys PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME themekeys COMMAND tst_themekeys)

    # plugin window sizes and shapes at the edges of an int
    add_executable(tst_windowdecl tests/cpp/tst_windowdecl.cpp src/plugins/WindowShape.cpp)
    target_include_directories(tst_windowdecl PRIVATE src/plugins)
    target_link_libraries(tst_windowdecl PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME windowdecl COMMAND tst_windowdecl)

    # the sidecar's stdout: NDJSON framing and reply ids
    add_executable(tst_rpcclient tests/cpp/tst_rpcclient.cpp
        src/rpc/RpcClient.cpp src/rpc/SidecarProcess.cpp src/rpc/NodeBootstrap.cpp)
    target_include_directories(tst_rpcclient PRIVATE src/rpc src/core)
    target_link_libraries(tst_rpcclient PRIVATE Qt6::Core Qt6::Network Qt6::Test melo_pluginguard)
    add_test(NAME rpcclient COMMAND tst_rpcclient)

    # The theme format's pure functions. Links the real ThemeFormat.
    add_executable(tst_contextmenuguard tests/cpp/tst_contextmenuguard.cpp)
    target_include_directories(tst_contextmenuguard PRIVATE src/core)
    target_link_libraries(tst_contextmenuguard PRIVATE Qt6::Quick Qt6::Test)
    add_test(NAME contextmenuguard COMMAND tst_contextmenuguard)
    set_tests_properties(contextmenuguard PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # a popup's face within the room its shadow takes
    add_executable(tst_shadowregion tests/cpp/tst_shadowregion.cpp)
    target_include_directories(tst_shadowregion PRIVATE src/core)
    target_link_libraries(tst_shadowregion PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME shadowregion COMMAND tst_shadowregion)

    add_executable(tst_popupsizeguard tests/cpp/tst_popupsizeguard.cpp)
    target_include_directories(tst_popupsizeguard PRIVATE src/core)
    target_link_libraries(tst_popupsizeguard PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME popupsizeguard COMMAND tst_popupsizeguard)
    set_tests_properties(popupsizeguard PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # a drop outside every window told from Esc: the Wayland signal, the stub without it
    add_executable(tst_dragoutcome tests/cpp/tst_dragoutcome.cpp src/core/DragOutcome.cpp)
    target_include_directories(tst_dragoutcome PRIVATE src/core)
    target_link_libraries(tst_dragoutcome PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    if(MELO_SIGNAL_SPY)
        target_link_libraries(tst_dragoutcome PRIVATE Qt6::CorePrivate)
        target_compile_definitions(tst_dragoutcome PRIVATE MELO_HAVE_SIGNAL_SPY)
    endif()
    add_test(NAME dragoutcome COMMAND tst_dragoutcome)
    set_tests_properties(dragoutcome PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # the editor's click count: a double click is one step down the stack
    add_executable(tst_pickbridge tests/cpp/tst_pickbridge.cpp src/core/PickBridge.cpp)
    target_include_directories(tst_pickbridge PRIVATE src/core)
    target_link_libraries(tst_pickbridge PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
    add_test(NAME pickbridge COMMAND tst_pickbridge)
    set_tests_properties(pickbridge PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # the media filter on a decoded picture
    add_executable(tst_mediafilter tests/cpp/tst_mediafilter.cpp src/media/MediaFilter.cpp)
    target_include_directories(tst_mediafilter PRIVATE src/media)
    target_compile_definitions(tst_mediafilter PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_mediafilter PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME mediafilter COMMAND tst_mediafilter)

    add_executable(tst_thumbdrop tests/cpp/tst_thumbdrop.cpp src/media/ThumbImageProvider.cpp src/media/MediaFilter.cpp)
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

    # a grey tinted keeps its luminance; a colour's own tint gives it back
    add_executable(tst_tint tests/cpp/tst_tint.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_tint PRIVATE src/core)
    target_compile_definitions(tst_tint PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_tint PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME tint COMMAND tst_tint)

    # a tint's layers drawn by its places, as Apply and Position say
    add_executable(tst_tintlayers tests/cpp/tst_tintlayers.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_tintlayers PRIVATE src/core)
    target_link_libraries(tst_tintlayers PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME tintlayers COMMAND tst_tintlayers)

    # pictures under the All colours shift: baked copies, the sources untouched
    add_executable(tst_picturebake tests/cpp/tst_picturebake.cpp src/core/PictureBake.cpp src/core/ThemeAssets.cpp
        src/plugins/ZipReader.cpp src/plugins/ZipWriter.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_picturebake PRIVATE src/core src/plugins)
    target_link_libraries(tst_picturebake PRIVATE Qt6::Gui Qt6::Test ZLIB::ZLIB)
    add_test(NAME picturebake COMMAND tst_picturebake)
    set_tests_properties(picturebake PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")


    # Swatches at the level of the theme: the ui.themeSwatches override
    # answering instead of the theme's own, the union a save writes, and
    # Discard putting the theme's own back. A real ThemeStore over a temp
    # MELO_CONFIG_DIR, with the sidecar never started.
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

    # a theme's pictures: relative names, the archive, the import checks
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

    # theme import off the GUI thread: no stall, the synchronous result, cancel and quit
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

    # the splash a launch shows: the record for the worn theme, and the file following a switch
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

    # builtIn stays off disk: old files load without it, a forged one is a user theme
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

    # Modern worn with an old built-in's presets draws that built-in exactly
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

    # a bar panel's inline look and a key's inline face are drawn under keys of their own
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
    # its benchmark runs once here; ./tst_barpanels syncInlineCost measures it
    add_test(NAME barpanels COMMAND tst_barpanels -iterations 1)
    set_tests_properties(barpanels PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # layouts, edits and themes save as format 13; older ones load converted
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

    # an older melo's settings, migrated, draw what that melo drew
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

    # the worn presets: picks, Light/Dark/Auto, Custom per preset, the global modifiers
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
    # offscreen ignores setColorScheme: the test puts in a theme that takes it
    find_package(Qt6 REQUIRED COMPONENTS GuiPrivate)
    target_link_libraries(tst_themepresetsstore PRIVATE Qt6::GuiPrivate)
    add_test(NAME themepresetsstore COMMAND tst_themepresetsstore)
    set_tests_properties(themepresetsstore PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # the draft: edits to any look part, Save adds parts, a switch drops edits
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

    # theme edits fuzzed: save, reload, undo, preview and export round trips (tests/cpp/data/themefuzz)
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

    # every theme on disk resolves unchanged; the tree, scopes and tints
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
    # Qt's own palette: a platform theme hands in the desktop's accent
    set_tests_properties(themetree PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_QPA_PLATFORMTHEME=")

    # a theme's tile baked off screen, and the key that names it
    add_executable(tst_previewbaker
        tests/cpp/tst_previewbaker.cpp
        src/core/PreviewBaker.cpp
        src/core/PlayerState.h src/core/Track.h
        src/core/PreviewStore.cpp
        src/media/ThumbImageProvider.cpp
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

    # An SVG folded into a glyph entry: the viewBox, the shapes, the one
    # translate that folds, and the files it has to refuse. Pure ThemeFormat,
    # so the samples are strings rather than files on disk.
    add_executable(tst_glyphimport tests/cpp/tst_glyphimport.cpp src/core/ThemeFormat.cpp src/core/ThemeTree.cpp)
    target_include_directories(tst_glyphimport PRIVATE src/core)
    target_link_libraries(tst_glyphimport PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME glyphimport COMMAND tst_glyphimport)

    # Which blur protocol is spoken, from registry and capability events, and
    # the region ext is sent. Header only; no compositor.
    add_executable(tst_blursupport tests/cpp/tst_blursupport.cpp)
    target_include_directories(tst_blursupport PRIVATE src/core)
    target_link_libraries(tst_blursupport PRIVATE Qt6::Gui Qt6::Test)
    add_test(NAME blursupport COMMAND tst_blursupport)

    # The QML->C++ QVariant boundary, where a JS object becomes null unless it
    # is unwrapped. Needs Qml for QJSEngine.
    add_executable(tst_jsboundary tests/cpp/tst_jsboundary.cpp)
    target_include_directories(tst_jsboundary PRIVATE src/core)
    target_link_libraries(tst_jsboundary PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME jsboundary COMMAND tst_jsboundary)

    # Font family and size are settings; a box around text drawn at a literal
    # pixel count is not. Both have clipped real labels here.
    add_executable(tst_fontreactive tests/cpp/tst_fontreactive.cpp)
    target_compile_definitions(tst_fontreactive PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_fontreactive PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME fontreactive COMMAND tst_fontreactive)

    # The bundled fonts load; a theme's font list and `monospace` resolve.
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
    # no system fonts, so the result does not depend on what this machine has
    set_tests_properties(themefonts PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen;FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/no-system-fonts.conf")

    # Regional-indicator letters, faces and flags draw from the emoji font, in colour.
    add_executable(tst_emojitext tests/cpp/tst_emojitext.cpp)
    target_compile_definitions(tst_emojitext PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_emojitext PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME emojitext COMMAND tst_emojitext)
    set_tests_properties(emojitext PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # The QML suites. The runner must come from the Qt we build against: the
    # distro's /usr/bin/qmltestrunner-qt6 fails every suite on a library
    # mismatch. Ask the imported qmake where its own bin directory is, and look
    # there first.
    get_target_property(_melo_qmake_exe Qt6::qmake IMPORTED_LOCATION)
    get_filename_component(_melo_qt_bin "${_melo_qmake_exe}" DIRECTORY)
    # NAMES_PER_DIR matters as much as the hint: without it find_program looks
    # for the FIRST name in every directory before trying the second, so the
    # distro's qmltestrunner-qt6 in /usr/bin would beat the plain qmltestrunner
    # sitting in the Qt we are actually building against.
    find_program(MELO_QMLTESTRUNNER NAMES qmltestrunner-qt6 qmltestrunner
                 NAMES_PER_DIR
                 HINTS "${_melo_qt_bin}" "${QT6_INSTALL_PREFIX}/bin"
                       /usr/lib64/qt6/bin /usr/lib/qt6/bin)
    if(MELO_QMLTESTRUNNER)
        file(GLOB MELO_QML_TESTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_*.qml")
        # offscreen: these run in CI and over ssh, where there is no display
        set(_melo_qml_env "QT_QPA_PLATFORM=offscreen")
        if(WIN32)
            # Windows' offscreen platform reads only QT_QPA_FONTDIR; with no font every glyph is a box
            list(APPEND _melo_qml_env "QT_QPA_FONTDIR=${CMAKE_CURRENT_SOURCE_DIR}/assets/fonts")
            # melo.exe runs Fusion (main.cpp)
            list(APPEND _melo_qml_env "QT_QUICK_CONTROLS_STYLE=Fusion")
        endif()
        foreach(qt_file ${MELO_QML_TESTS})
            get_filename_component(qt_name ${qt_file} NAME_WE)
            # its "// ctest:" lines are read here, so an edit to it reconfigures
            set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${qt_file})
            # "// ctest: own run: test_x" runs test_x as <file>-test_x and the
            # file's other functions as <file>, so ctest runs them in parallel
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
            # a suite that reads the shipped files marks itself
            file(STRINGS ${qt_file} _melo_reads REGEX "^// ctest: file reads$")
            if(_melo_reads)
                list(APPEND _melo_test_env "QML_XHR_ALLOW_FILE_READ=1")
            endif()
            # a suite that loads Main.qml marks itself, and gets stand-ins for melo's C++ types
            file(STRINGS ${qt_file} _melo_stubs REGEX "^// ctest: melo stubs$")
            if(_melo_stubs)
                list(APPEND _melo_test_env "QML_IMPORT_PATH=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/stubs")
            endif()
            foreach(qt_run ${_melo_runs})
                # Offscreen defaults to the software scene graph, which skips every
                # ShaderEffect case. With an X display (xvfb in CI) the offscreen
                # platform can create a GLX context, so render through OpenGL; with
                # none, forcing OpenGL crashes the runner, so keep the default.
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
        # an SVG picture's reported size depends on the device pixel ratio
        add_test(NAME tst_imagefills_dpr-scaled
                 COMMAND ${MELO_QMLTESTRUNNER} -input
                         ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_imagefills_dpr.qml)
        set_tests_properties(tst_imagefills_dpr-scaled PROPERTIES
            ENVIRONMENT "${_melo_qml_env};QT_SCALE_FACTOR=2")
        # outlines at the user's desktop scale
        add_test(NAME tst_outline-1.9
                 COMMAND ${MELO_QMLTESTRUNNER} -input
                         ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/tst_outline.qml)
        set_tests_properties(tst_outline-1.9 PROPERTIES
            ENVIRONMENT "${_melo_qml_env};QT_SCALE_FACTOR=1.9")
        # text placed by font metrics, in Windows CI's fonts
        if(UNIX)
            foreach(_melo_wf tst_capcentre tst_tabfit)
                add_test(NAME ${_melo_wf}-winfonts
                         COMMAND ${MELO_QMLTESTRUNNER} -input
                                 ${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/${_melo_wf}.qml)
                set_tests_properties(${_melo_wf}-winfonts PROPERTIES
                    ENVIRONMENT "${_melo_qml_env};QML_XHR_ALLOW_FILE_READ=1;FONTCONFIG_FILE=${CMAKE_CURRENT_SOURCE_DIR}/tests/qml/windows-fonts.conf")
            endforeach()
        endif()
    else()
        message(WARNING "qmltestrunner not found — the QML suites will not run")
    endif()
    # these draw with the GPU and compare grabs; in parallel they miss frames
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

    # Mini/full switch placement: the shared rule, and the KWin script it writes
    # run in a QJSEngine against the previous script.
    add_executable(tst_minifollow tests/cpp/tst_minifollow.cpp src/core/MiniFollow.h)
    target_include_directories(tst_minifollow PRIVATE src/core)
    target_link_libraries(tst_minifollow PRIVATE Qt6::Core Qt6::Qml Qt6::Test)
    add_test(NAME minifollow COMMAND tst_minifollow)

    # KWin opacity confirmation: what is sent again, when, and how often.
    add_executable(tst_opacityconfirm tests/cpp/tst_opacityconfirm.cpp src/core/OpacityConfirm.h)
    target_include_directories(tst_opacityconfirm PRIVATE src/core)
    target_link_libraries(tst_opacityconfirm PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME opacityconfirm COMMAND tst_opacityconfirm)

    # Sort clicks, album cards across a sort, id lookups: a real LibraryStore
    # fed a library/get reply, the sidecar never started.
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
    target_link_libraries(tst_librarystore PRIVATE Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME librarystore COMMAND tst_librarystore)
    set_tests_properties(librarystore PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # The subscriptions list and feed from subs/list and subs/feed replies,
    # the state lookup under any id, and the flow's answers; no sidecar runs.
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

    # File dialogs against a fake FileChooser portal on a private bus
    find_program(MELO_DBUS_RUN_SESSION dbus-run-session)
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux" AND MELO_DBUS_RUN_SESSION)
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

    # The Subscriptions page's groups, new counts, seen state per identity,
    # filters and sorts over handed-in list and feed replies; no sidecar runs.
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

    # Who gets to switch the FFT on: SpectrumSource alone, Qt6::Core only. The
    # host side of the wiring is asserted in tst_windowsnap.
    add_executable(tst_spectrumarbiter
        tests/cpp/tst_spectrumarbiter.cpp
        src/vis/SpectrumSource.cpp
        src/vis/SpectrumSource.h)
    target_include_directories(tst_spectrumarbiter PRIVATE src/vis)
    target_link_libraries(tst_spectrumarbiter PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME spectrumarbiter COMMAND tst_spectrumarbiter)

    # Renders one projectM frame through the real item into a real FBO and
    # asserts the pixels are not all black; logs cannot show a black
    # visualiser. Skips without a GL 3.3 context rather than failing on a
    # machine that cannot answer.
    if(UNIX AND NOT APPLE AND MELO_MEDIA_LIBS)
        # BlendRect's claim is that the HARDWARE blends it with the real
        # framebuffer. Only pixels can confirm that, so this one renders.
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
        # Offscreen through OpenGL when an X display can give a GLX context: the
        # software adaptation has no custom materials, so the suite would pass
        # vacuously. Forcing OpenGL with no display aborts; then it skips.
        set(_melo_gl_run "if [ -n \"$DISPLAY\" ]; then export QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl; fi; exec \"$0\"")
        add_test(NAME blendmodes COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_blendmodes>)
        set_tests_properties(blendmodes PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

        # The window's shape as geometry: the SVG path reader, the nine-slice
        # stretch and the input region a shape writes. What it draws is
        # checked by eye; what it clicks is checked here.
        add_executable(tst_windowmask tests/cpp/tst_windowmask.cpp src/ui/WindowShapeItem.cpp)
        target_include_directories(tst_windowmask PRIVATE src/ui src/core)
        target_link_libraries(tst_windowmask PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Qml Qt6::Quick Qt6::Test)
        add_test(NAME windowmask COMMAND tst_windowmask)
        set_tests_properties(windowmask PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        # ...and again where a device pixel is not a logical one: every
        # distance the border reads is in logical pixels and the field it reads
        # them from is not, which is exactly where the two can part company
        add_test(NAME windowmask-scaled COMMAND tst_windowmask)
        set_tests_properties(windowmask-scaled PROPERTIES
            ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_SCALE_FACTOR=2")

        # A held window renders nothing until released: the main window
        # through a mini bar resize.
        add_executable(tst_framehold tests/cpp/tst_framehold.cpp src/core/FrameHold.h)
        target_include_directories(tst_framehold PRIVATE src/core)
        target_link_libraries(tst_framehold PRIVATE Qt6::Gui Qt6::Quick Qt6::Test)
        add_test(NAME framehold COMMAND tst_framehold)
        set_tests_properties(framehold PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        # A staged blur change presents a frame on an idle window.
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
            # The planar material on the GPU; runs like blendmodes.
            add_executable(tst_videoplanes tests/cpp/tst_videoplanes.cpp
                src/vis/VideoSurface.cpp src/vis/VideoPlanes.cpp src/media/MediaFilter.cpp)
            target_include_directories(tst_videoplanes PRIVATE src/vis src/audio src/media)
            target_compile_definitions(tst_videoplanes PRIVATE MELO_VIDEO_PLANES MELO_VIDEOPLANES_TEST)
            target_link_libraries(tst_videoplanes PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::GuiPrivate Qt6::Test)
            qt_add_resources(tst_videoplanes "tst_video_shaders"
                PREFIX "/melo/shaders"
                BASE ${CMAKE_CURRENT_BINARY_DIR}
                FILES ${MELO_VIDEO_QSB})
            # a fragment stage that no driver links, for the fallback to RGBA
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

        # each C++ material's vertex and fragment stages declare one uniform block
        add_executable(tst_shaderblocks tests/cpp/tst_shaderblocks.cpp)
        target_link_libraries(tst_shaderblocks PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Test)
        target_compile_definitions(tst_shaderblocks PRIVATE MELO_BINARY_DIR="${CMAKE_CURRENT_BINARY_DIR}")
        if(MELO_VIDEO_PLANES)
            target_compile_definitions(tst_shaderblocks PRIVATE MELO_VIDEO_PLANES)
        endif()
        add_dependencies(tst_shaderblocks melo_shaders)
        add_test(NAME shaderblocks COMMAND tst_shaderblocks)

        # mediafilter.glsl against the CPU filter, the same picture through both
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
            USE_PROJECTM4    # same API selection the melo target makes
            MELO_DEV_PRESET_DIR="${CMAKE_CURRENT_SOURCE_DIR}/vendor/presets")
        target_link_libraries(tst_visualizer PRIVATE
            Qt6::Gui Qt6::Quick Qt6::OpenGL Qt6::Test ${MELO_PM_LIBS})
        add_test(NAME visualizer COMMAND sh -c "${_melo_gl_run}" $<TARGET_FILE:tst_visualizer>)
        set_tests_properties(visualizer PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    endif()

    # A visualizer background's picture in the preview baker's engine.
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

    # symlink and fifo rows: Unix only
    if(UNIX)
        # Containment regression test for the plugin QML engine.
        # MELO_DEV_PLUGIN_IMPORT_DIR is defined on `melo` only, so this target
        # defines it for PluginImportDir.h. MeloUiArchives takes a settings getter, not a
        # MeloUiSettings*, so it links without the coordinator/sidecar/gstreamer
        # world.
        add_executable(tst_plugincontainment
            tests/cpp/tst_plugincontainment.cpp
            src/plugins/PluginUiHost.cpp
            src/plugins/MeloUiArchives.cpp
            src/plugins/MeloUiArchives.h
            src/plugins/SkinArchive.cpp
            src/plugins/SkinImageProvider.cpp
            src/plugins/ZipReader.cpp
            src/ui/BlendItem.cpp)
        target_include_directories(tst_plugincontainment PRIVATE src/plugins src/core src/vis src/ui)
        target_compile_definitions(tst_plugincontainment PRIVATE
            MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
            MELO_TEST_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures"
            # melo's QQmlApplicationEngine cannot be built in a unit test, so
            # onlyPluginUiHostRegistersTheArchiveProvider() scans the repo (not just
            # src/, so helpers elsewhere are caught) for addImageProvider calls.
            MELO_REPO_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_plugincontainment PRIVATE
            Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test ZLIB::ZLIB)
        add_dependencies(tst_plugincontainment melo_plugin_imports)
        add_test(NAME plugincontainment COMMAND tst_plugincontainment)
    endif()
    # the copy fallback for machines without symlinks builds the same curated set
    add_test(NAME pluginimports-copy
             COMMAND ${CMAKE_COMMAND}
                     -DQT_QML_DIR=${MELO_QT_QML_DIR}
                     -DOUT_DIR=${CMAKE_BINARY_DIR}/plugin-qml-imports-copytest
                     -DGENERATOR=${CMAKE_CURRENT_SOURCE_DIR}/cmake/GeneratePluginImports.cmake
                     -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/cmake/tst_pluginimports_copy.cmake)

    # Content fidelity + containment for the queue view a plugin is handed.
    # MeloUiQueueView has its own translation unit precisely so this links
    # against QueueModel alone — keep it that way.
    # a title's <img src> never makes melo's text items fetch it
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

    # EQ curve, preamp and balance. AudioEngine IS constructible here: the test
    # sets MELO_FAKE_SINK, which swaps the audio sink for a fakesink, so the
    # pipeline builds without a device. Balance stays at the PlayerState seam.
    add_executable(tst_audioengine
        tests/cpp/tst_audioengine.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp
        src/core/PlayerState.h
        src/core/Track.h)
    target_include_directories(tst_audioengine PRIVATE src/audio src/core src/vis)
    target_link_libraries(tst_audioengine PRIVATE
        Qt6::Core Qt6::Qml Qt6::Network Qt6::Test ${MELO_GST_LIB})
    melo_add_shards(audioengine tst_audioengine 4)

    # Playback device: the list, the fallback when the chosen one goes, and ui.audioDevice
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

    # The startup sound: its own pipeline, melo's output and volume, off when switched off
    add_executable(tst_startupsound
        tests/cpp/tst_startupsound.cpp
        src/audio/StartupSound.cpp
        src/audio/AudioDevices.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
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
    target_link_libraries(tst_gstcheck PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME gstcheck COMMAND tst_gstcheck)

    # Windows keeps four gst-libav decoders; avdec_opus ranks above opusdec when its gst-libav trims Opus
    add_executable(tst_libavranks tests/cpp/tst_libavranks.cpp src/audio/LibavRanks.h)
    target_include_directories(tst_libavranks PRIVATE src/audio)
    target_link_libraries(tst_libavranks PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME libavranks COMMAND tst_libavranks)
    add_executable(tst_pcmqueue tests/cpp/tst_pcmqueue.cpp)
    target_include_directories(tst_pcmqueue PRIVATE src/audio)
    target_link_libraries(tst_pcmqueue PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME pcmqueue COMMAND tst_pcmqueue)

    # where a track starts and ends with silence, SponsorBlock and the crossfade
    add_executable(tst_skipbounds tests/cpp/tst_skipbounds.cpp src/core/SkipBounds.h)
    target_include_directories(tst_skipbounds PRIVATE src/core)
    target_link_libraries(tst_skipbounds PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME skipbounds COMMAND tst_skipbounds)

    # Windows: OpenSSL's config, providers and engines come from melo's folder only
    add_executable(tst_opensslenv tests/cpp/tst_opensslenv.cpp src/core/OpenSslEnv.h)
    target_include_directories(tst_opensslenv PRIVATE src/core)
    target_link_libraries(tst_opensslenv PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME opensslenv COMMAND tst_opensslenv)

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

    # the stderr tee is Unix-only
    if(UNIX)
        # the log file: rotation, redaction, the stderr tee and handler chaining
        add_executable(tst_logfile tests/cpp/tst_logfile.cpp src/core/LogFile.cpp)
        target_include_directories(tst_logfile PRIVATE src/core)
        target_link_libraries(tst_logfile PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME logfile COMMAND tst_logfile)
    endif()

    # which browser stores are read: only one picked and allowed
    add_executable(tst_accountreads tests/cpp/tst_accountreads.cpp)
    target_compile_definitions(tst_accountreads PRIVATE
        MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_accountreads PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Test)
    add_test(NAME accountreads COMMAND tst_accountreads)
    set_tests_properties(accountreads PROPERTIES
        ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # the AppImage updater is Linux-only
    if(UNIX)
        # AppImage updates: zsync's control file and matching, the Range download, the decision
        add_executable(tst_appimageupdate tests/cpp/tst_appimageupdate.cpp
            src/core/Zsync.cpp src/core/ZsyncJob.cpp src/core/AppImageUpdater.cpp)
        target_include_directories(tst_appimageupdate PRIVATE src/core)
        target_compile_definitions(tst_appimageupdate PRIVATE
            MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_appimageupdate PRIVATE Qt6::Core Qt6::Network Qt6::Test)
        add_test(NAME appimageupdate COMMAND tst_appimageupdate)

        # the AppImage's applications-menu entry, under a scratch XDG_DATA_HOME
        add_executable(tst_desktopentry tests/cpp/tst_desktopentry.cpp src/core/DesktopEntry.cpp)
        target_include_directories(tst_desktopentry PRIVATE src/core)
        qt_add_resources(tst_desktopentry "tst_desktop_entry" PREFIX "/melo/desktop" BASE resources
                         FILES resources/melo.desktop resources/melo.png)
        target_compile_definitions(tst_desktopentry PRIVATE
            MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_desktopentry PRIVATE Qt6::Core Qt6::Test)
        add_test(NAME desktopentry COMMAND tst_desktopentry)
    endif()

    # a second launch hands its files to the running melo
    add_executable(tst_singleinstance tests/cpp/tst_singleinstance.cpp)
    target_include_directories(tst_singleinstance PRIVATE src/core)
    target_link_libraries(tst_singleinstance PRIVATE Qt6::Core Qt6::Gui Qt6::Network Qt6::Test)
    add_test(NAME singleinstance COMMAND tst_singleinstance)
    set_tests_properties(singleinstance PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # where melo cannot update itself: the release check behind the update banner
    add_executable(tst_releasecheck tests/cpp/tst_releasecheck.cpp src/core/ReleaseCheck.cpp)
    target_include_directories(tst_releasecheck PRIVATE src/core)
    target_link_libraries(tst_releasecheck PRIVATE Qt6::Core Qt6::Gui Qt6::Network Qt6::Test melo_pluginguard)
    add_test(NAME releasecheck COMMAND tst_releasecheck)

    # the lite AppImage's Node download: checksum, then bin/node only
    if(NOT WIN32)
        add_executable(tst_nodebootstrap tests/cpp/tst_nodebootstrap.cpp src/rpc/NodeBootstrap.cpp)
        target_include_directories(tst_nodebootstrap PRIVATE src/rpc)
        target_link_libraries(tst_nodebootstrap PRIVATE Qt6::Core Qt6::Network Qt6::Test melo_pluginguard)
        add_test(NAME nodebootstrap COMMAND tst_nodebootstrap)
    endif()

    # the Check for updates rows exist only in an AppImage
    # First run's Player row and the swatch rows over a stand-in theme store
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
        # melo started through a package's symbolic link, and sharun's AppImage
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
    add_executable(tst_hostenv tests/cpp/tst_hostenv.cpp)
    target_link_libraries(tst_hostenv PRIVATE Qt6::Core Qt6::Test)
    add_test(NAME hostenv COMMAND tst_hostenv)
    add_executable(tst_proxyenv tests/cpp/tst_proxyenv.cpp)
    target_link_libraries(tst_proxyenv PRIVATE Qt6::Network Qt6::Test)
    add_test(NAME proxyenv COMMAND tst_proxyenv)

    # The app-wide idle clock: silence is idle, any input wakes it.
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

    # Auto sync: a known shift between two sounds is found, through GStreamer too
    add_executable(tst_avsync tests/cpp/tst_avsync.cpp src/audio/AvSync.cpp)
    target_include_directories(tst_avsync PRIVATE src/audio)
    target_link_libraries(tst_avsync PRIVATE Qt6::Core Qt6::Test ${MELO_GST_LIB})
    add_test(NAME avsync COMMAND tst_avsync)

    add_executable(tst_queuemodel tests/cpp/tst_queuemodel.cpp src/core/QueueModel.h src/core/Track.h)
    target_include_directories(tst_queuemodel PRIVATE src/core)
    target_link_libraries(tst_queuemodel PRIVATE Qt6::Core Qt6::Gui Qt6::Qml Qt6::Test)
    add_test(NAME queuemodel COMMAND tst_queuemodel)

    # EQ write direction: a plugin moves a band, melo's EQ window follows, the
    # saved preset is untouched. Real EqWindow.qml -> MeloUiEq ->
    # PlaybackCoordinator -> AudioEngine; Settings and WindowCtl are stubbed.
    # SidecarService is never start()ed; its constructor only wires signals.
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
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_eqsync PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_eqsync PRIVATE
        MELO_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_eqsync PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME eqsync COMMAND tst_eqsync)

    # Shuffle/repeat sequencing. Drives the REAL PlaybackCoordinator::advance()
    # via the engine's trackEnded signal, because the ruling under test is that
    # end-of-track and manual next share one policy path — a stand-in for the
    # coordinator could not show that. Same headless seam as tst_eqsync.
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
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_advancepolicy PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_advancepolicy PRIVATE
        MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs")
    target_link_libraries(tst_advancepolicy PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME advancepolicy COMMAND tst_advancepolicy)

    # A track that cannot be loaded: the real coordinator against a fake
    # sidecar (written by the test, run on the system node) that refuses
    # yt/getStream with each error code.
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
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_playfailure PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_playfailure PRIVATE
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-playfail-sidecar.mjs")
    target_link_libraries(tst_playfailure PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    melo_add_shards(playfailure tst_playfailure 2)

    # YouTube Music's Up next chips: the real coordinator against a fake sidecar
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
        src/audio/AvSync.cpp
        src/core/SettingsStore.cpp
        src/core/LogFile.cpp
        src/rpc/SidecarService.cpp
        src/rpc/RpcClient.cpp
        src/rpc/SidecarProcess.cpp
        src/rpc/NodeBootstrap.cpp
        src/audio/AudioEngine.cpp
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_queuechips PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_queuechips PRIVATE
        MELO_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/src/qml"
        MELO_FAKE_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/tests/cpp/data/fake-chips-sidecar.mjs")
    target_link_libraries(tst_queuechips PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME queuechips COMMAND tst_queuechips)

    # MeloUi.theme over melo's real Theme.qml, and MeloUi.player's track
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
        src/audio/SourceDeck.cpp
        src/audio/VideoDeck.cpp
        src/vis/SpectrumSource.cpp)
    target_include_directories(tst_plugintheme PRIVATE src/plugins src/core src/rpc src/audio src/vis)
    target_compile_definitions(tst_plugintheme PRIVATE MELO_SOURCE_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
    target_link_libraries(tst_plugintheme PRIVATE
        Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network Qt6::Test ZLIB::ZLIB ${MELO_GST_LIB})
    add_test(NAME plugintheme COMMAND tst_plugintheme)
    set_tests_properties(plugintheme PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")

    # Window shaping from region.txt, on the real PluginWindowHost and real
    # offscreen QQuickWindows: the shape and the silence rule share
    # QWindow::setMask, so a stand-in host could not show a collision. The
    # MeloUi cone is linked with null dependencies and never started.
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
        src/audio/SourceDeck.cpp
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

    # KWin script generators and the D-Bus geometry receiver: Linux only
    if(UNIX AND NOT APPLE)
        # Per-window compositor geometry and drag snapping on real QQuickWindows
        # (same cone as tst_windowshape). Runs the generated KWin script in a
        # QJSEngine against a fake `workspace` to test the pid guard.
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
            src/audio/SourceDeck.cpp
            src/audio/VideoDeck.cpp
            src/vis/SpectrumSource.cpp)
        target_include_directories(tst_windowsnap PRIVATE
            src/plugins src/core src/rpc src/audio src/vis)
        target_compile_definitions(tst_windowsnap PRIVATE
            MELO_DEV_PLUGIN_IMPORT_DIR="${MELO_PLUGIN_IMPORT_DIR}"
            MELO_DEV_SIDECAR="${CMAKE_CURRENT_SOURCE_DIR}/sidecar/dist/melo-sidecar.mjs"
            # The window tests hand a real multi-window manifest to the real host;
            # tests/fixtures/skin-plugin carries its declaration.
            MELO_TEST_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures"
            # docs/plugins.md is read by everyFacadeMemberIsInTheDocs.
            MELO_REPO_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
        target_link_libraries(tst_windowsnap PRIVATE
            Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Network ${MELO_DBUS_LIB} Qt6::Test
            ZLIB::ZLIB ${MELO_GST_LIB})
        add_dependencies(tst_windowsnap melo_plugin_imports)
        add_test(NAME windowsnap COMMAND tst_windowsnap)
    endif()

    # The forwarder Main.qml uses once several plugins own windows. Only the
    # empty hub is driven, but PluginWindowsHub.cpp calls
    # PluginWindowHost::setActive/opacityEntries, so the whole cone links.
    # Populated-hub behaviour is covered by tst_windowsnap and tst_windowshape.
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
        src/audio/SourceDeck.cpp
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

    # Gesture occupancy, application QShortcut, plugin-id split. No
    # PluginWindowHost: this binary is the map, not the chrome that fires it.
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

    # Every test gets a TIMEOUT (ctest default: 1500s) because the failure mode
    # is a hang, e.g. a fifo opened without O_NONBLOCK (MeloUiArchives.cpp),
    # which no in-test timing assertion can catch. Values are generous multiples
    # of observed runtimes; containment races a real symlink swap for 3s.
    if(TARGET tst_plugincontainment)
        set_tests_properties(plugincontainment PROPERTIES TIMEOUT 60)    # ~3.5s
    endif()
    set_tests_properties(jsonrowmodel      PROPERTIES TIMEOUT 30)
    set_tests_properties(portalfilter      PROPERTIES TIMEOUT 30)
    set_tests_properties(fileurl           PROPERTIES TIMEOUT 30)
    set_tests_properties(paths             PROPERTIES TIMEOUT 30)
    set_tests_properties(queueview         PROPERTIES TIMEOUT 30)
    # Two rows WAIT OUT the 16ms analysis timer to observe what did or did not
    # reach the ring, so a broken build hangs in qWait rather than answering
    # wrongly. ctest is the detector.
    set_tests_properties(spectrumarbiter   PROPERTIES TIMEOUT 30)    # ~0.3s
    # Builds real windows offscreen; two of its rows are elapsed-time bounds on
    # a hostile argument, so the ctest timeout is the outer guard for a scan
    # conversion that never returns.
    set_tests_properties(windowshape       PROPERTIES TIMEOUT 60)
    # Real windows offscreen again, and several rows WAIT OUT the host's 120ms
    # settle timer to prove nothing happened. The cycle row's failure mode is a
    # walk that never returns, so ctest is the outer guard there.
    if(TARGET tst_windowsnap)
        set_tests_properties(windowsnap        PROPERTIES TIMEOUT 60)
    endif()
    # No windows, no timers: one construction and two reads.
    set_tests_properties(pluginwindowshub  PROPERTIES TIMEOUT 30)
    # Occupancy, key install, typing flag. QShortcut needs QGuiApplication
    # (QTEST_MAIN + Qt6::Gui); no PluginWindowHost, no live windows.
    set_tests_properties(commandmap        PROPERTIES TIMEOUT 30)
    set_tests_properties(interceptmap      PROPERTIES TIMEOUT 30)
    # gstreamer builds a real pipeline; slower, and slower again on a cold runner
    get_property(_melo_tests DIRECTORY PROPERTY TESTS)
    list(FILTER _melo_tests INCLUDE REGEX "^audioengine")
    set_tests_properties(${_melo_tests}    PROPERTIES TIMEOUT 120)
    set_tests_properties(eqsync            PROPERTIES TIMEOUT 120)
    set_tests_properties(advancepolicy     PROPERTIES TIMEOUT 120)
endif()

include(tests/local.cmake OPTIONAL)

# every test binary that compiles a QML-facing store gets the guard's registry
get_property(_melo_targets DIRECTORY PROPERTY BUILDSYSTEM_TARGETS)
foreach(_t IN LISTS _melo_targets)
    get_target_property(_type ${_t} TYPE)
    if(_t MATCHES "^tst_" AND _type STREQUAL "EXECUTABLE")
        target_link_libraries(${_t} PRIVATE melo_pluginguard)
        # ThemeStore reads and writes theme archives
        get_target_property(_srcs ${_t} SOURCES)
        if("src/plugins/ZipWriter.cpp" IN_LIST _srcs)
            target_link_libraries(${_t} PRIVATE ZLIB::ZLIB)
        endif()
    endif()
endforeach()

# every test runs melo silent: fake audio output and no startup sound
get_property(_melo_tests DIRECTORY PROPERTY TESTS)
foreach(_t IN LISTS _melo_tests)
    set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT "MELO_FAKE_SINK=1;MELO_STARTUP_SOUND=0")
endforeach()

# a test that names no platform runs offscreen, so ctest never opens a window on the desktop
if(NOT WIN32)
    get_property(_melo_tests DIRECTORY PROPERTY TESTS)
    foreach(_t IN LISTS _melo_tests)
        get_test_property(${_t} ENVIRONMENT _melo_env)
        if(NOT _melo_env MATCHES "QT_QPA_PLATFORM=")
            set_property(TEST ${_t} APPEND PROPERTY ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
        endif()
    endforeach()
endif()

# offscreen tests draw through Qt 6.12's offscreen plugin with its GLX resize fixed
# (tests/offscreen-plugin): the stock plugin can draw grabs only in their first 100x100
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

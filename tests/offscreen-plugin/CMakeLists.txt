# Qt 6.12's offscreen platform plugin with one change, for the tests only: its GLX
# window is made again at each new size instead of resized (qoffscreenintegration_x11.cpp,
# "melo:"). A lost resize left a window drawing only its first 100x100: 22 of 600
# windows under load (NVIDIA, Xwayland). Tests load it through QT_PLUGIN_PATH.
set(CMAKE_AUTOMOC ON)
qt_add_plugin(melo_test_offscreen SHARED CLASS_NAME QOffscreenIntegrationPlugin PLUGIN_TYPE platforms OUTPUT_NAME qoffscreen)
set_target_properties(melo_test_offscreen PROPERTIES LIBRARY_OUTPUT_DIRECTORY ${MELO_TEST_PLUGIN_DIR}/platforms)
target_sources(melo_test_offscreen PRIVATE main.cpp qoffscreencommon.cpp qoffscreenintegration.cpp
               qoffscreenwindow.cpp qoffscreenintegration_x11.cpp)
target_link_libraries(melo_test_offscreen PRIVATE Qt6::Core Qt6::CorePrivate Qt6::Gui Qt6::GuiPrivate X11::X11)

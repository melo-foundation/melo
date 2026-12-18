set(CMAKE_AUTOMOC ON)
qt_add_plugin(melo_test_offscreen SHARED CLASS_NAME QOffscreenIntegrationPlugin PLUGIN_TYPE platforms OUTPUT_NAME qoffscreen)
set_target_properties(melo_test_offscreen PROPERTIES LIBRARY_OUTPUT_DIRECTORY ${MELO_TEST_PLUGIN_DIR}/platforms)
target_sources(melo_test_offscreen PRIVATE main.cpp qoffscreencommon.cpp qoffscreenintegration.cpp
               qoffscreenwindow.cpp qoffscreenintegration_x11.cpp)
target_link_libraries(melo_test_offscreen PRIVATE Qt6::Core Qt6::CorePrivate Qt6::Gui Qt6::GuiPrivate X11::X11)

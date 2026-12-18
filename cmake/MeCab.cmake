set(MELO_MECAB_VER 0.996)
set(MELO_MECAB_SHA256 e073325783135b72e666145c781bb48fada583d5224fb2490fb6c1403ba69c59)
set(MELO_MECAB_URLS
    "https://deb.debian.org/debian/pool/main/m/mecab/mecab_0.996.orig.tar.gz"
    "https://src.fedoraproject.org/repo/pkgs/mecab/mecab-0.996.tar.gz/7603f8975cea2496d88ed62545ba973f/mecab-0.996.tar.gz")
set(MELO_IPADIC_VER 2.7.0-20070801)
set(MELO_IPADIC_SHA256 b62f527d881c504576baed9c6ef6561554658b175ce6ae0096a60307e49e3523)
set(MELO_IPADIC_URLS
    "https://deb.debian.org/debian/pool/main/m/mecab-ipadic/mecab-ipadic_2.7.0-20070801+main.orig.tar.gz"
    "https://src.fedoraproject.org/repo/pkgs/mecab-ipadic/mecab-ipadic-2.7.0-20070801.tar.gz/e09556657cc70e45564c6514a6b08495/mecab-ipadic-2.7.0-20070801.tar.gz")

set(_melo_mecab_cache "${CMAKE_CURRENT_SOURCE_DIR}/vendor/mecab-src")

function(melo_mecab_fetch name sha urls out)
    set(file "${_melo_mecab_cache}/${name}")
    if(EXISTS "${file}")
        file(SHA256 "${file}" have)
        if(have STREQUAL sha)
            set(${out} "${file}" PARENT_SCOPE)
            return()
        endif()
        file(REMOVE "${file}")
    endif()
    foreach(url IN LISTS urls)
        message(STATUS "melo: fetching ${url}")
        file(DOWNLOAD "${url}" "${file}.part" EXPECTED_HASH SHA256=${sha} STATUS st TLS_VERIFY ON)
        list(GET st 0 code)
        if(code EQUAL 0)
            file(RENAME "${file}.part" "${file}")
            set(${out} "${file}" PARENT_SCOPE)
            return()
        endif()
        file(REMOVE "${file}.part")
    endforeach()
    set(${out} "" PARENT_SCOPE)
endfunction()

function(melo_mecab_unpack tarball sha dirname out)
    set(root "${CMAKE_BINARY_DIR}/mecab-src")
    file(GLOB patches "${CMAKE_CURRENT_SOURCE_DIR}/patches/${dirname}-*.patch")
    list(SORT patches)
    set(stamp "${sha}")
    foreach(p IN LISTS patches)
        file(SHA256 "${p}" ph)
        string(APPEND stamp "\n${ph}")
    endforeach()
    set(was "")
    if(EXISTS "${root}/${dirname}/.sha256")
        file(READ "${root}/${dirname}/.sha256" was)
    endif()
    if(NOT was STREQUAL stamp)
        file(REMOVE_RECURSE "${root}/${dirname}")
        file(ARCHIVE_EXTRACT INPUT "${tarball}" DESTINATION "${root}")
        foreach(p IN LISTS patches)
            melo_mecab_patch("${root}/${dirname}" "${p}")
        endforeach()
        file(WRITE "${root}/${dirname}/.sha256" "${stamp}")
    endif()
    set(${out} "${root}/${dirname}" PARENT_SCOPE)
endfunction()

function(melo_mecab_patch dir p)
    find_package(Git QUIET)
    set(hints "")
    if(GIT_EXECUTABLE)
        get_filename_component(gd "${GIT_EXECUTABLE}" DIRECTORY)
        list(APPEND hints "${gd}/../usr/bin" "${gd}/../../usr/bin")
    endif()
    find_program(MELO_PATCH_TOOL patch HINTS ${hints})
    if(MELO_PATCH_TOOL)
        execute_process(COMMAND "${MELO_PATCH_TOOL}" -p1 --forward --batch -i "${p}"
                        WORKING_DIRECTORY "${dir}" RESULT_VARIABLE rc OUTPUT_VARIABLE log ERROR_VARIABLE log)
    elseif(GIT_EXECUTABLE)
        get_filename_component(parent "${dir}" DIRECTORY)
        execute_process(COMMAND "${CMAKE_COMMAND}" -E env "GIT_CEILING_DIRECTORIES=${parent}" --unset=GIT_DIR
                                "${GIT_EXECUTABLE}" apply -p1 "${p}"
                        WORKING_DIRECTORY "${dir}" RESULT_VARIABLE rc OUTPUT_VARIABLE log ERROR_VARIABLE log)
    else()
        message(FATAL_ERROR "melo: patching MeCab needs patch or git. Install patch")
    endif()
    if(NOT rc EQUAL 0)
        message(FATAL_ERROR "melo: ${p} does not apply to ${dir}:\n${log}")
    endif()
endfunction()

file(MAKE_DIRECTORY "${_melo_mecab_cache}")
melo_mecab_fetch(mecab-${MELO_MECAB_VER}.tar.gz ${MELO_MECAB_SHA256} "${MELO_MECAB_URLS}" _mecab_tgz)
melo_mecab_fetch(mecab-ipadic-${MELO_IPADIC_VER}.tar.gz ${MELO_IPADIC_SHA256} "${MELO_IPADIC_URLS}" _ipadic_tgz)
if(NOT _mecab_tgz OR NOT _ipadic_tgz)
    message(WARNING "could not fetch MeCab or IPADIC; Japanese names get no reading. Retry: reconfigure")
    return()
endif()
melo_mecab_unpack("${_mecab_tgz}" ${MELO_MECAB_SHA256} mecab-${MELO_MECAB_VER} MELO_MECAB_SRC)
melo_mecab_unpack("${_ipadic_tgz}" ${MELO_IPADIC_SHA256} mecab-ipadic-${MELO_IPADIC_VER} MELO_IPADIC_SRC)

set(_s "${MELO_MECAB_SRC}/src")
add_library(melo_mecab STATIC
    ${_s}/char_property.cpp ${_s}/connector.cpp ${_s}/context_id.cpp ${_s}/dictionary.cpp
    ${_s}/dictionary_compiler.cpp ${_s}/dictionary_generator.cpp ${_s}/dictionary_rewriter.cpp ${_s}/eval.cpp
    ${_s}/feature_index.cpp ${_s}/iconv_utils.cpp ${_s}/lbfgs.cpp ${_s}/learner.cpp ${_s}/learner_tagger.cpp
    ${_s}/libmecab.cpp ${_s}/nbest_generator.cpp ${_s}/param.cpp ${_s}/string_buffer.cpp ${_s}/tagger.cpp
    ${_s}/tokenizer.cpp ${_s}/utils.cpp ${_s}/viterbi.cpp ${_s}/writer.cpp)
target_include_directories(melo_mecab PUBLIC "${_s}")
set_target_properties(melo_mecab PROPERTIES CXX_STANDARD 14 CXX_STANDARD_REQUIRED ON CXX_EXTENSIONS OFF
                                            POSITION_INDEPENDENT_CODE ON)
target_compile_definitions(melo_mecab PRIVATE
    PACKAGE="mecab" VERSION="${MELO_MECAB_VER}" DIC_VERSION=102 MECAB_DEFAULT_RC="mecabrc" HAVE_GETENV)
if(WIN32)
    target_compile_definitions(melo_mecab PUBLIC DLL_EXPORT UNICODE _UNICODE)
    target_compile_definitions(melo_mecab PRIVATE _CRT_SECURE_NO_DEPRECATE MECAB_USE_THREAD HAVE_WINDOWS_H
                                                  HAVE_UNSIGNED_LONG_LONG_INT)
    set_target_properties(melo_mecab PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded)
    target_compile_options(melo_mecab PRIVATE /w /EHsc)
    target_link_libraries(melo_mecab PUBLIC advapi32)
else()
    find_package(Threads REQUIRED)
    target_compile_definitions(melo_mecab PRIVATE
        HAVE_CTYPE_H HAVE_DIRENT_H HAVE_FCNTL_H HAVE_GETPAGESIZE HAVE_ICONV ICONV_CONST= HAVE_INTTYPES_H HAVE_MMAP
        HAVE_OPENDIR HAVE_PTHREAD_H HAVE_STDINT_H HAVE_STDLIB_H HAVE_STRING_H HAVE_SYS_MMAN_H HAVE_SYS_STAT_H
        HAVE_SYS_TYPES_H HAVE_UNISTD_H HAVE_GCC_ATOMIC_OPS HAVE_TLS_KEYWORD MECAB_USE_THREAD)
    target_compile_options(melo_mecab PRIVATE -w)
    target_link_libraries(melo_mecab PUBLIC Threads::Threads)
endif()

add_executable(melo-mecab-dict-index ${_s}/mecab-dict-index.cpp)
target_link_libraries(melo-mecab-dict-index PRIVATE melo_mecab)
set_target_properties(melo-mecab-dict-index PROPERTIES CXX_STANDARD 14 CXX_EXTENSIONS OFF)
if(WIN32)
    set_target_properties(melo-mecab-dict-index PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded)
endif()

set(MELO_READINGS_DIC "${CMAKE_BINARY_DIR}/readings/ja")
set(_dic_files sys.dic matrix.bin char.bin unk.dic dicrc)
list(TRANSFORM _dic_files PREPEND "${MELO_READINGS_DIC}/" OUTPUT_VARIABLE _dic_out)
add_custom_command(
    OUTPUT ${_dic_out}
    COMMAND ${CMAKE_COMMAND} -E make_directory "${MELO_READINGS_DIC}"
    COMMAND melo-mecab-dict-index -d "${MELO_IPADIC_SRC}" -o "${MELO_READINGS_DIC}" -f EUC-JP -t UTF-8
    COMMAND ${CMAKE_COMMAND} -E copy "${MELO_IPADIC_SRC}/dicrc" "${MELO_READINGS_DIC}/dicrc"
    DEPENDS melo-mecab-dict-index "${MELO_IPADIC_SRC}/.sha256"
    COMMENT "Compiling IPADIC"
    VERBATIM)
add_custom_target(melo_readings_dic ALL DEPENDS ${_dic_out})

add_executable(melo-mecab src/readings/melo-mecab.cpp)
target_link_libraries(melo-mecab PRIVATE melo_mecab)
add_dependencies(melo-mecab melo_readings_dic)
if(WIN32)
    set_target_properties(melo-mecab PROPERTIES MSVC_RUNTIME_LIBRARY MultiThreaded)
else()
    target_compile_options(melo-mecab PRIVATE -Wall -Wextra)
    include(CheckLinkerFlag)
    check_linker_flag(CXX "-static-libstdc++" MELO_STATIC_LIBSTDCXX)
    if(MELO_STATIC_LIBSTDCXX)
        target_link_options(melo-mecab PRIVATE -static-libstdc++ -static-libgcc)
    endif()
endif()

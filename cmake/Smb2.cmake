set(MELO_SMB2_VER 7.0.0)
set(MELO_SMB2_SHA256 494c238c7b067781d5ceaa89bb588add88d3e6ad3733fb1f65d296ac23fc5590)
set(MELO_SMB2_URLS "https://github.com/sahlberg/libsmb2/archive/refs/tags/libsmb2-${MELO_SMB2_VER}.tar.gz")

if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
    return()
endif()

set(_smb2_cache "${CMAKE_CURRENT_SOURCE_DIR}/vendor/libsmb2-src")
set(_smb2_tgz "${_smb2_cache}/libsmb2-${MELO_SMB2_VER}.tar.gz")
file(MAKE_DIRECTORY "${_smb2_cache}")
if(EXISTS "${_smb2_tgz}")
    file(SHA256 "${_smb2_tgz}" _have)
    if(NOT _have STREQUAL MELO_SMB2_SHA256)
        file(REMOVE "${_smb2_tgz}")
    endif()
endif()
if(NOT EXISTS "${_smb2_tgz}")
    foreach(url IN LISTS MELO_SMB2_URLS)
        message(STATUS "melo: fetching ${url}")
        file(DOWNLOAD "${url}" "${_smb2_tgz}.part" EXPECTED_HASH SHA256=${MELO_SMB2_SHA256} STATUS st TLS_VERIFY ON)
        list(GET st 0 code)
        if(code EQUAL 0)
            file(RENAME "${_smb2_tgz}.part" "${_smb2_tgz}")
            break()
        endif()
        file(REMOVE "${_smb2_tgz}.part")
    endforeach()
endif()
if(NOT EXISTS "${_smb2_tgz}")
    message(WARNING "could not fetch libsmb2; network shares need a desktop mount. Retry: reconfigure")
    return()
endif()

find_path(MELO_GSSAPI_INCLUDE gssapi/gssapi.h)
find_library(MELO_GSSAPI_LIB gssapi_krb5)
find_library(MELO_KRB5_LIB krb5)
if(MELO_GSSAPI_INCLUDE AND MELO_GSSAPI_LIB AND MELO_KRB5_LIB)
    set(_smb2_krb5 ON)
    message(STATUS "melo-smb: Kerberos through ${MELO_GSSAPI_LIB}")
else()
    set(_smb2_krb5 OFF)
    message(STATUS "melo-smb: no gssapi_krb5 headers, NTLM only")
endif()

include(ExternalProject)
string(REPLACE ";" "|" _smb2_launcher "${CMAKE_C_COMPILER_LAUNCHER}")
set(_smb2_prefix "${CMAKE_BINARY_DIR}/libsmb2")
set(_smb2_lib "${_smb2_prefix}/lib/libsmb2.a")
ExternalProject_Add(melo_libsmb2_build
    URL "${_smb2_tgz}"
    URL_HASH SHA256=${MELO_SMB2_SHA256}
    DOWNLOAD_EXTRACT_TIMESTAMP ON
    PREFIX "${CMAKE_BINARY_DIR}/libsmb2-build"
    INSTALL_DIR "${_smb2_prefix}"
    LIST_SEPARATOR |
    CMAKE_ARGS
        -DCMAKE_INSTALL_PREFIX=<INSTALL_DIR>
        -DCMAKE_BUILD_TYPE=Release
        -DCMAKE_C_COMPILER=${CMAKE_C_COMPILER}
        -DCMAKE_C_COMPILER_LAUNCHER=${_smb2_launcher}
        -DCMAKE_POSITION_INDEPENDENT_CODE=ON
        -DLIB_SUFFIX=
        -DBUILD_SHARED_LIBS=OFF
        -DENABLE_EXAMPLES=OFF
        -DENABLE_UTILS=OFF
        -DENABLE_LIBDCERPC=OFF
        -DENABLE_LIBQUIC=OFF
        -DENABLE_RDMA=OFF
        -DENABLE_OPENSSL=OFF
        -DENABLE_GSSAPI=${_smb2_krb5}
        -DENABLE_LIBKRB5=${_smb2_krb5}
    BUILD_BYPRODUCTS "${_smb2_lib}")

file(MAKE_DIRECTORY "${_smb2_prefix}/include")
add_library(melo_libsmb2 STATIC IMPORTED)
set_target_properties(melo_libsmb2 PROPERTIES
    IMPORTED_LOCATION "${_smb2_lib}"
    INTERFACE_INCLUDE_DIRECTORIES "${_smb2_prefix}/include")
add_dependencies(melo_libsmb2 melo_libsmb2_build)
if(_smb2_krb5)
    set_property(TARGET melo_libsmb2 APPEND PROPERTY INTERFACE_LINK_LIBRARIES ${MELO_GSSAPI_LIB} ${MELO_KRB5_LIB})
endif()

find_package(Threads REQUIRED)
add_executable(melo-smb src/smb/melo-smb.cpp)
target_include_directories(melo-smb PRIVATE src/smb)
target_link_libraries(melo-smb PRIVATE melo_libsmb2 Threads::Threads)
target_compile_options(melo-smb PRIVATE -Wall -Wextra)
set_target_properties(melo-smb PROPERTIES CXX_STANDARD 17 CXX_STANDARD_REQUIRED ON)
include(CheckLinkerFlag)
check_linker_flag(CXX "-static-libstdc++" MELO_SMB_STATIC_LIBSTDCXX)
if(MELO_SMB_STATIC_LIBSTDCXX)
    target_link_options(melo-smb PRIVATE -static-libstdc++ -static-libgcc)
endif()

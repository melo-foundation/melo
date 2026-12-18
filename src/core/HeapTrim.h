#pragma once
#if defined(__GLIBC__)
#include <malloc.h>
#endif

inline void meloTrimHeap() {
#if defined(__GLIBC__)
    malloc_trim(0);
#endif
}

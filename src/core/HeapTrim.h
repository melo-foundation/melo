#pragma once
#if defined(__GLIBC__)
#include <malloc.h>
#endif

// Gives the heap's free pages back to the system: glibc keeps them otherwise,
// in every thread's arena. A few ms; no-op off glibc.
inline void meloTrimHeap() {
#if defined(__GLIBC__)
    malloc_trim(0);
#endif
}

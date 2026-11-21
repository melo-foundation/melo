#pragma once
#include <QString>

// `melo --check-gst <dir>`: decodes every file in dir to raw audio/video through
// uridecodebin, prints one line per file, and returns how many failed. CI runs it
// on the packaged plugin set so a missing plugin fails the build.
int meloGstCheck(const QString& dir);

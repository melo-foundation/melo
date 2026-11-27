#pragma once
#include <QRegion>
#include <QVariantList>

// A plugin window's shape: a list of polygons (point lists or flat coordinate
// lists) as one region. Polygons it cannot express, past the caps or over the
// scan budget are dropped and counted in `dropped`.
QRegion windowShapeRegion(const QVariantList& polygons, int* dropped = nullptr);

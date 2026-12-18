#pragma once
#include <QRegion>
#include <QVariantList>

QRegion windowShapeRegion(const QVariantList& polygons, int* dropped = nullptr);

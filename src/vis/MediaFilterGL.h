#pragma once
// The media filter as an OpenGL pass: the visualizer's, and the parity test's against the CPU.
#include "MediaFilter.h"
#include "BlueNoise64.h"
#include <QOpenGLFunctions>
#include <QByteArray>
#include <QOpenGLShaderProgram>
#include <QSize>
#include <QVector4D>

namespace mediafilter {

// mediafilter.glsl (`include`) over a texture `src`, as a full-frame pass; `head` is the
// #version line and any precision
inline QByteArray glVertexSource(const QByteArray& head) {
    return head + "out vec2 vTex;\n"
        "void main() { vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;\n"
        "  vTex = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }\n";
}
inline QByteArray glFragmentSource(const QByteArray& head, const QByteArray& include) {
    return head + "in vec2 vTex;\nout vec4 fragColor;\nuniform sampler2D src;\n"
        "uniform vec4 mfKind; uniform vec4 mfOpacity; uniform vec4 mfSize; uniform vec4 mfP2[4]; uniform vec4 mfP3[4];\n"
        "uniform vec4 mfPal[16]; uniform vec4 mfPalAt; uniform vec4 mfPalN; uniform sampler2D mfNoise;\n"
        "uniform vec4 mfP4[4]; uniform vec4 mfP5[4]; uniform vec4 mfP6[4];\n"
        "vec3 mfSource(vec2 uv) { return texture(src, uv).rgb; }\n" + include +
        "\nvoid main() { fragColor = vec4(mfApply(mfSource(vTex), vTex), 1.0); }\n";
}
// the layers onto a bound program, for a frame of `size` pixels
inline void glSetUniforms(QOpenGLShaderProgram& p, const std::vector<Layer>& layers, QSize size) {
    float kinds[4], opac[4], p2[16], p3[16], pal[64], palAt[4], palN[4], p4[16], p5[16], p6[16];
    packUniforms(layers, kinds, opac, p2, p3, pal, palAt, palN, p4, p5, p6);
    QVector4D v2[4], v3[4], v4[4], v5[4], v6[4], vp[16];
    for (int i = 0; i < 4; ++i) {
        v4[i] = QVector4D(p4[i * 4], p4[i * 4 + 1], p4[i * 4 + 2], p4[i * 4 + 3]);
        v5[i] = QVector4D(p5[i * 4], p5[i * 4 + 1], p5[i * 4 + 2], p5[i * 4 + 3]);
        v6[i] = QVector4D(p6[i * 4], p6[i * 4 + 1], p6[i * 4 + 2], p6[i * 4 + 3]);
        v2[i] = QVector4D(p2[i * 4], p2[i * 4 + 1], p2[i * 4 + 2], p2[i * 4 + 3]);
        v3[i] = QVector4D(p3[i * 4], p3[i * 4 + 1], p3[i * 4 + 2], p3[i * 4 + 3]);
    }
    for (int i = 0; i < 16; ++i) vp[i] = QVector4D(pal[i * 4], pal[i * 4 + 1], pal[i * 4 + 2], pal[i * 4 + 3]);
    p.setUniformValue("mfKind", QVector4D(kinds[0], kinds[1], kinds[2], kinds[3]));
    p.setUniformValue("mfOpacity", QVector4D(opac[0], opac[1], opac[2], opac[3]));
    p.setUniformValue("mfSize", QVector4D(size.width(), size.height(), 0, 0));
    p.setUniformValueArray("mfP2", v2, 4);
    p.setUniformValueArray("mfP3", v3, 4);
    p.setUniformValueArray("mfP4", v4, 4);
    p.setUniformValueArray("mfP5", v5, 4);
    p.setUniformValueArray("mfP6", v6, 4);
    p.setUniformValueArray("mfPal", vp, 16);
    p.setUniformValue("mfPalAt", QVector4D(palAt[0], palAt[1], palAt[2], palAt[3]));
    p.setUniformValue("mfPalN", QVector4D(palN[0], palN[1], palN[2], palN[3]));
}

// the blue-noise tile as a GL texture on the current context, nearest; the caller deletes it
inline GLuint glNoiseTexture(QOpenGLFunctions* f) {
    GLuint t = 0;
    f->glGenTextures(1, &t);
    f->glBindTexture(GL_TEXTURE_2D, t);
    f->glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    f->glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    f->glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    f->glTexImage2D(GL_TEXTURE_2D, 0, GL_R8, 64, 64, 0, GL_RED, GL_UNSIGNED_BYTE, kBlueNoise64);
    f->glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    return t;
}

}  // namespace mediafilter

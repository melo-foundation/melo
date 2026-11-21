#include <QtTest>
#include <QFile>
#include <rhi/qshader.h>

// Every material's stages declare the same uniform block. AMD's OpenGL driver
// will not link a program whose vertex and fragment blocks differ, so the
// scene graph fails that pipeline on every frame (melo's video on Windows).
class TstShaderBlocks : public QObject {
    Q_OBJECT

    static QShader load(const QString& name) {
        QFile f(QStringLiteral(MELO_BINARY_DIR "/") + name);
        return f.open(QIODevice::ReadOnly) ? QShader::fromSerialized(f.readAll()) : QShader();
    }
    static QString describe(const QShaderDescription::UniformBlock& b) {
        QString s = QStringLiteral("%1 %2 bytes:").arg(QString::fromLatin1(b.blockName)).arg(b.size);
        for (const auto& m : b.members) {
            s += QStringLiteral(" %1@%2").arg(QString::fromLatin1(m.name)).arg(m.offset);
            for (int d : m.arrayDims) s += QStringLiteral("[%1]").arg(d);
        }
        return s;
    }

private slots:
    void stagesShareTheirBlock_data() {
        QTest::addColumn<QString>("vert");
        QTest::addColumn<QString>("frag");
        QTest::newRow("blend") << "blend.vert.qsb" << "blend.frag.qsb";
        QTest::newRow("blend_tex") << "blend_tex.vert.qsb" << "blend_tex.frag.qsb";
        QTest::newRow("windowshape") << "windowshape.vert.qsb" << "windowshape.frag.qsb";
#ifdef MELO_VIDEO_PLANES
        QTest::newRow("videoplanes nv12") << "videoplanes.vert.qsb" << "videoplanes_nv12.frag.qsb";
        QTest::newRow("videoplanes i420") << "videoplanes.vert.qsb" << "videoplanes_i420.frag.qsb";
#endif
    }
    void stagesShareTheirBlock() {
        QFETCH(QString, vert);
        QFETCH(QString, frag);
        const QShader vs = load(vert), fs = load(frag);
        QVERIFY2(vs.isValid(), qPrintable(vert));
        QVERIFY2(fs.isValid(), qPrintable(frag));
        const auto vb = vs.description().uniformBlocks(), fb = fs.description().uniformBlocks();
        QCOMPARE(vb.size(), fb.size());
        for (qsizetype i = 0; i < vb.size(); ++i)
            QCOMPARE(describe(vb[i]), describe(fb[i]));
    }
};

QTEST_GUILESS_MAIN(TstShaderBlocks)
#include "tst_shaderblocks.moc"

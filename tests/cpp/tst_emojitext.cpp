#include <QtTest>
#include <QFontDatabase>
#include <QGlyphRun>
#include <QProcess>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include <QRawFont>
#include <QTextLayout>

// Titles spelled in regional indicators, one per letter with U+200C between,
// draw from the emoji font, as in browsers; so do faces, hearts and flags.
// Card and bar text is Qt Quick's distance-field Text.
class TestEmojiText : public QObject {
    Q_OBJECT

    // "NIGHT GLOW" (YouTube U3uwZ0IK0UA)
    static QString nightGlow() {
        return QString::fromUtf8("🇳‌🇮‌🇬‌🇭‌🇹‌ 🇬‌🇱‌🇴‌🇼‌");
    }
    static QString iLoveDangling() {
        return QString::fromUtf8("🇮‌ 🇱‌🇴‌🇻‌🇪‌ 🇩‌🇦‌🇳‌🇬‌🇱‌🇮‌"
                                 "🇳‌🇬‌ 🇴‌🇺‌🇹‌🇸‌🇮‌🇩‌🇪‌");
    }

    struct Glyph { QString family; quint32 index; };
    // the glyphs of each code point that is not a space or a joiner, in order
    static QList<Glyph> shape(const QString& text) {
        QFont font(QStringLiteral("Red Hat Display"));
        font.setPixelSize(24);
        QTextLayout layout(text, font);
        layout.beginLayout();
        layout.createLine();
        layout.endLayout();
        QList<Glyph> out;
        for (const QGlyphRun& run : layout.glyphRuns()) {
            const QRawFont raw = run.rawFont();
            const QList<quint32> skip = raw.glyphIndexesForString(QStringLiteral(" ‌️"));
            for (quint32 id : run.glyphIndexes())
                if (id == 0 || !skip.contains(id)) out << Glyph{raw.familyName(), id};
        }
        return out;
    }
    QString emoji_;

private slots:
    void initTestCase() {
        const QString assets = QStringLiteral(MELO_SOURCE_DIR "/assets/fonts/");
        for (const char* f : {"RedHatDisplay-Regular.otf", "RedHatDisplay-Bold.otf"})
            QVERIFY(QFontDatabase::addApplicationFont(assets + QLatin1String(f)) >= 0);
        const QList<Glyph> face = shape(QString::fromUtf8("😀"));
        if (face.isEmpty() || face[0].index == 0) QSKIP("no emoji font on this machine");
        emoji_ = face[0].family;
    }

    void regionalIndicatorLettersComeFromTheEmojiFont_data() {
        QTest::addColumn<QString>("text");
        QTest::addColumn<int>("letters");
        QTest::newRow("night glow") << nightGlow() << 9;
        QTest::newRow("i love dangling outside") << iLoveDangling() << 20;
        QTest::newRow("face heart flags") << QString::fromUtf8("😀❤️🇯🇵🇫🇷") << 4;
        QTest::newRow("odd indicator after a flag") << QString::fromUtf8("🇯🇵🇳") << 2;
    }
    void regionalIndicatorLettersComeFromTheEmojiFont() {
        QFETCH(QString, text);
        QFETCH(int, letters);
        const QList<Glyph> g = shape(text);
        QCOMPARE(g.size(), letters);
        for (const Glyph& x : g) {
            QVERIFY2(x.index != 0, qPrintable(x.family + " has no glyph"));
            QCOMPARE(x.family, emoji_);
        }
    }

    // joiners and bidi marks take no font of their own, so the line stays the font's line
    void invisibleCharactersKeepTheLineHeight_data() {
        QTest::addColumn<QString>("text");
        QTest::newRow("night glow") << nightGlow();
        QTest::newRow("right-to-left mark") << QString::fromUtf8("Abc‏ def");
        QTest::newRow("word joiner and bom") << QString::fromUtf8("A⁠b﻿c");
    }
    void invisibleCharactersKeepTheLineHeight() {
        QFETCH(QString, text);
        QFont font(QStringLiteral("Red Hat Display"));
        font.setPixelSize(20);
        const auto lineOf = [&](const QString& s) {
            QTextLayout l(s, font);
            l.beginLayout();
            QTextLine line = l.createLine();
            line.setLineWidth(10000);
            l.endLayout();
            return line.height();
        };
        QCOMPARE(lineOf(text), lineOf(QStringLiteral("Abc")));
    }

    // ink, and colour where fontconfig's emoji font is a colour font: a font
    // engine without its colour table draws nothing at all
    void theTitleDrawsInColourInQtQuickText() {
        QProcess fc;
        fc.start(QStringLiteral("fc-match"), {QStringLiteral("-f"), QStringLiteral("%{color}"), emoji_});
        const bool colour = fc.waitForFinished(5000) && fc.readAllStandardOutput().trimmed() == "True";

        QQmlEngine engine;
        QQmlComponent c(&engine);
        c.setData("import QtQuick\n"
                  "Window { width: 400; height: 60; color: 'white'; visible: true\n"
                  "  property alias text: t.text\n"
                  "  Text { id: t; x: 4; y: 10; color: 'black'; font.family: 'Red Hat Display';"
                  "         font.pixelSize: 28 } }", QUrl());
        std::unique_ptr<QObject> o(c.create());
        QVERIFY2(o, qPrintable(c.errorString()));
        auto* w = qobject_cast<QQuickWindow*>(o.get());
        o->setProperty("text", nightGlow());
        QVERIFY(QTest::qWaitForWindowExposed(w));
        const QImage img = w->grabWindow();
        QVERIFY(!img.isNull());
        int ink = 0, coloured = 0;
        for (int y = 0; y < img.height(); ++y)
            for (int x = 0; x < img.width(); ++x) {
                const QColor p = img.pixelColor(x, y);
                if (p.lightness() < 200) ++ink;
                if (p.hsvSaturation() > 80 && p.value() > 60) ++coloured;
            }
        QVERIFY2(ink > 200, qPrintable(QStringLiteral("%1 dark pixels").arg(ink)));
        if (colour)
            QVERIFY2(coloured > 200, qPrintable(QStringLiteral("%1 coloured pixels from %2").arg(coloured).arg(emoji_)));
    }
};

QTEST_MAIN(TestEmojiText)
#include "tst_emojitext.moc"

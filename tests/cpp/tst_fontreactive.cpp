#include <QtTest>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QRegularExpression>

class TestFontReactive : public QObject {
    Q_OBJECT

    static QStringList qmlFiles() {
        QStringList out;
        QDirIterator it(QStringLiteral(MELO_SOURCE_DIR) + "/src/qml",
                        QStringList{"*.qml"}, QDir::Files,
                        QDirIterator::Subdirectories);
        while (it.hasNext()) out << it.next();
        return out;
    }
    static QString read(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QString::fromUtf8(f.readAll())
                                           : QString();
    }

private slots:
    void everyLabelUsesTheThemeFont() {
        static const QRegularExpression glyph(
            QStringLiteral("text:\\s*\"[^A-Za-z0-9]{0,2}\""));
        QRegularExpression block(
            QStringLiteral("\\b(Text|TextInput|TextEdit)\\s*\\{"));
        QStringList bad;
        for (const QString& path : qmlFiles()) {
            if (path.contains(QStringLiteral("/style/"))) continue;
            const QString src = read(path);
            if (src.contains(QStringLiteral("alias font"))) continue;
            auto it = block.globalMatch(src);
            while (it.hasNext()) {
                const auto m = it.next();
                int depth = 0, i = m.capturedEnd() - 1;
                const int start = i;
                for (; i < src.size(); ++i) {
                    if (src[i] == '{') ++depth;
                    else if (src[i] == '}' && --depth == 0) break;
                }
                const QString body = src.mid(start, i - start);
                if (body.contains(QStringLiteral("family"))) continue;
                if (body.contains(QRegularExpression(
                        QStringLiteral("font\\s*:\\s*[A-Za-z_]"))))
                    continue;
                if (glyph.match(body).hasMatch()) continue;
                if (!body.contains(QStringLiteral("text")) &&
                    !body.contains(QStringLiteral("pixelSize"))) continue;
                bad << QFileInfo(path).fileName() + ": "
                       + body.left(60).simplified();
            }
        }
        QVERIFY2(bad.isEmpty(),
                 qPrintable("labels not bound to Theme.fontFamily:\n  "
                            + bad.join("\n  ")));
    }

    void everyGlyphSizeGoesThroughFs() {
        QRegularExpression px(
            QStringLiteral("pixelSize\\s*:\\s*(?!Theme\\.fs\\()([^\\n]*)"));
        QStringList bad;
        for (const QString& path : qmlFiles()) {
            if (path.contains(QStringLiteral("/style/"))) continue;
            const QString src = read(path);
            auto it = px.globalMatch(src);
            while (it.hasNext()) {
                const QString rest = it.next().captured(1).simplified();
                if (rest.contains(QStringLiteral("Theme.fs"))) continue;
                if (rest.contains(QStringLiteral("font.pixelSize"))) continue;
                if (rest.endsWith(QStringLiteral("// measuring size"))) continue;
                bad << QFileInfo(path).fileName() + ": pixelSize: " + rest;
            }
        }
        QVERIFY2(bad.isEmpty(),
                 qPrintable("glyph sizes that ignore fontScale:\n  "
                            + bad.join("\n  ")));
    }

    void noLiteralWidthOnALabel() {
        QRegularExpression block(QStringLiteral("\\b(Text|SkeletonValue"
                                                "|SkeletonText|ScrollText)\\s*\\{"));
        QRegularExpression litW(
            QStringLiteral("(?<![A-Za-z.])width\\s*:\\s*(\\d+)\\s*$"));
        QStringList bad;
        for (const QString& path : qmlFiles()) {
            if (path.contains(QStringLiteral("/style/"))) continue;
            const QString src = read(path);
            auto it = block.globalMatch(src);
            while (it.hasNext()) {
                const auto m = it.next();
                int depth = 0, i = m.capturedEnd() - 1;
                const int start = i;
                for (; i < src.size(); ++i) {
                    if (src[i] == '{') ++depth;
                    else if (src[i] == '}' && --depth == 0) break;
                }
                const QString body = src.mid(start, i - start);
                for (const QString& line : body.split('\n')) {
                    const auto w = litW.match(line.trimmed());
                    if (w.hasMatch())
                        bad << QFileInfo(path).fileName() + ": "
                               + m.captured(1) + " width: " + w.captured(1);
                }
            }
        }
        QVERIFY2(bad.isEmpty(),
                 qPrintable("text boxes frozen at one font's metrics:\n  "
                            + bad.join("\n  ")));
    }
};

QTEST_MAIN(TestFontReactive)
#include "tst_fontreactive.moc"

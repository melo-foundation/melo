#include <QtTest>
#include <QJsonObject>
#include "PlayLine.h"
#include "../../src/audio/UriLog.h"

class TestPlayLine : public QObject {
    Q_OBJECT
private slots:
    void youtubeNamesTheResolver() {
        const QJsonObject res{{"url", "http://127.0.0.1:4100/s/ab12"}, {"via", "innertube (guest; YTMUSIC itag 251)"}};
        QCOMPARE(PlayLine::line("6ObvFPLk8eI", "Song", "", res, false),
                 QStringLiteral("6ObvFPLk8eI \"Song\" from YouTube: innertube (guest; YTMUSIC itag 251)"));
        QCOMPARE(PlayLine::line("6ObvFPLk8eI", "Song", "youtube", res, true),
                 QStringLiteral("6ObvFPLk8eI \"Song\" from YouTube: innertube (guest; YTMUSIC itag 251), prefetched"));
    }
    void pluginNamesThePlugin() {
        const QJsonObject res{{"url", "https://cf-media.sndcdn.com/x.mp3"}, {"from", "SoundCloud"}, {"via", "plugin stream"}};
        QCOMPARE(PlayLine::line("sc:1", "Song", "soundcloud", res, false),
                 QStringLiteral("sc:1 \"Song\" from SoundCloud: plugin stream"));
        QCOMPARE(PlayLine::line("sc:1", "Song", "soundcloud", {{"url", "https://a/b"}}, false),
                 QStringLiteral("sc:1 \"Song\" from soundcloud: stream"));
    }
    void aFileNamesItsPath() {
        const QJsonObject res{{"url", "file:///home/u/Music/melo/6ObvFPLk8eI.opus"}, {"via", "ignored"}};
        QCOMPARE(PlayLine::line("6ObvFPLk8eI", "A %1 title", "", res, false),
                 QStringLiteral("6ObvFPLk8eI \"A %1 title\" from file: /home/u/Music/melo/6ObvFPLk8eI.opus"));
    }
    void namesTheCopyAndItsQuality() {
        const QJsonObject res{{"url", "http://127.0.0.1:4100/s/ab12"}, {"via", "innertube (guest; YTMUSIC itag 251)"},
                              {"copy", QJsonObject{{"key", "youtube:dQw4w9WgXcQ"}}},
                              {"quality", QJsonObject{{"codec", "opus"}, {"bitrate", 129.6}, {"estimated", true}}}};
        QCOMPARE(PlayLine::line("local-3f", "Title", "", res, false),
                 QStringLiteral("local-3f \"Title\" copy youtube:dQw4w9WgXcQ (YouTube: innertube (guest; YTMUSIC itag 251), Opus ~130 kbps)"));
        QCOMPARE(PlayLine::line("local-3f", "Title", "", res, true),
                 QStringLiteral("local-3f \"Title\" copy youtube:dQw4w9WgXcQ (YouTube: innertube (guest; YTMUSIC itag 251), Opus ~130 kbps, prefetched)"));
    }
    void aFallbackNamesWhatFailed() {
        const QJsonObject res{{"url", "file:///home/u/Music/melo/abc.flac"}, {"copy", QJsonObject{{"key", "downloaded:abc"}}},
                              {"quality", QJsonObject{{"codec", "flac"}, {"sampleRate", 44100}, {"estimated", false}}}};
        QCOMPARE(PlayLine::line("abc", "Song", "", res, false, {"youtube:abc"}),
                 QStringLiteral("abc \"Song\" copy downloaded:abc (file: /home/u/Music/melo/abc.flac, FLAC 44.1 kHz) after youtube:abc failed"));
        QCOMPARE(PlayLine::line("abc", "Song", "", res, false, {"youtube:abc", "soundcloud:sc:1"}),
                 QStringLiteral("abc \"Song\" copy downloaded:abc (file: /home/u/Music/melo/abc.flac, FLAC 44.1 kHz) after youtube:abc, soundcloud:sc:1 failed"));
    }
    void qualityReadsAsTheCopyMenu() {
        QCOMPARE(PlayLine::quality({{"codec", "opus"}, {"bitrate", 130}}), QStringLiteral("Opus 130 kbps"));
        QCOMPARE(PlayLine::quality({{"codec", "mp4a.40.2"}, {"bitrate", 127.5}, {"estimated", true}}), QStringLiteral("AAC ~128 kbps"));
        QCOMPARE(PlayLine::quality({{"codec", "FLAC"}, {"sampleRate", 48000}, {"bitrate", 900}}), QStringLiteral("FLAC 48 kHz"));
        QCOMPARE(PlayLine::quality({{"sampleRate", 96000}, {"lossless", true}}), QStringLiteral("Lossless 96 kHz"));
        QCOMPARE(PlayLine::quality({{"lossless", true}, {"estimated", true}}), QStringLiteral("~Lossless"));
        QCOMPARE(PlayLine::quality({{"codec", "aac"}, {"bitrate", 160}, {"lossless", true}, {"estimated", true}}), QStringLiteral("~AAC"));
        QCOMPARE(PlayLine::quality({{"codec", "mp3"}}), QStringLiteral("MP3"));
        QCOMPARE(PlayLine::quality({{"codec", "flac"}, {"lossless", true}, {"estimated", true}}), QStringLiteral("~FLAC"));
        QCOMPARE(PlayLine::quality({{"estimated", true}}), QString());
        QCOMPARE(PlayLine::quality({{"codec", "weird"}, {"bitrate", 64}}), QStringLiteral("64 kbps"));
        QCOMPARE(PlayLine::quality({}), QString());
    }
    void losslessNamesItsBitDepth() {
        QCOMPARE(PlayLine::quality({{"codec", "flac"}, {"sampleRate", 96000}, {"bitDepth", 24}}), QStringLiteral("FLAC 24-bit 96 kHz"));
        QCOMPARE(PlayLine::quality({{"codec", "alac"}, {"bitDepth", 16}}), QStringLiteral("ALAC 16-bit"));
        QCOMPARE(PlayLine::quality({{"codec", "opus"}, {"bitrate", 130}, {"bitDepth", 16}}), QStringLiteral("Opus 130 kbps"));
        QCOMPARE(PlayLine::quality({{"codec", "flac"}, {"sampleRate", 44100}, {"bitDepth", 16}, {"channels", 1}}),
                 QStringLiteral("FLAC 16-bit 44.1 kHz mono"));
        QCOMPARE(PlayLine::quality({{"codec", "flac"}, {"sampleRate", 48000}, {"channels", 6}}), QStringLiteral("FLAC 48 kHz 6 ch"));
        QCOMPARE(PlayLine::quality({{"codec", "opus"}, {"bitrate", 130}, {"channels", 2}}), QStringLiteral("Opus 130 kbps"));
        QCOMPARE(PlayLine::quality({{"codec", "aac"}, {"sampleRate", 44100}}), QStringLiteral("AAC 44.1 kHz"));
    }
    void aPlayingCopyShowsWhatItDecodes() {
        const QJsonObject flacGuess{{"codec", "flac"}, {"sampleRate", 44100}, {"lossless", true}, {"estimated", true}};
        QCOMPARE(PlayLine::quality(flacGuess), QStringLiteral("FLAC ~44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(flacGuess, "flac", 96000, 2, 24, false)), QStringLiteral("FLAC 24-bit 96 kHz"));
        const QJsonObject itag251{{"codec", "opus"}, {"bitrate", 130}, {"sampleRate", 48000}, {"estimated", true}};
        QCOMPARE(PlayLine::quality(PlayLine::measured(itag251, "opus", 48000, 2, 32, true)), QStringLiteral("Opus ~130 kbps"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(itag251, "wav", 8000, 1, 16, false)), QStringLiteral("WAV 16-bit 8 kHz mono"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "vorbis", 44100, 2, 32, true)), QStringLiteral("Vorbis 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(flacGuess, "", 48000, 2, 16, false)), QStringLiteral("FLAC 16-bit 48 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({{"estimated", true}}, "vorbis", 44100, 2, 32, true)), QStringLiteral("Vorbis 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "wav", 48000, 2, 32, true)), QStringLiteral("WAV 48 kHz"));
    }
    void aPlayingCopyShowsItsOwnBitrate() {
        const QJsonObject aac256{{"codec", "aac"}, {"bitrate", 256}, {"sampleRate", 44100}, {"estimated", true}};
        QCOMPARE(PlayLine::quality(PlayLine::measured(aac256, "mp3", 44100, 2, 32, true, 192, false)), QStringLiteral("MP3 192 kbps"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(aac256, "mp3", 44100, 2, 32, true)), QStringLiteral("MP3 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(aac256, "aac", 44100, 2, 32, true)), QStringLiteral("AAC ~256 kbps"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(aac256, "aac", 44100, 2, 32, true, 251, true)), QStringLiteral("AAC ~251 kbps"));
        QCOMPARE(PlayLine::quality(PlayLine::measured(aac256, "aac", 44100, 2, 32, true, 256, false)), QStringLiteral("AAC 256 kbps"));
        QJsonObject guess = aac256;
        guess.insert("guess", true);
        QCOMPARE(PlayLine::quality(PlayLine::measured(guess, "aac", 44100, 2, 32, true)), QStringLiteral("AAC 44.1 kHz"));
    }
    void rawSamplesAreNamedByTheirFile() {
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "wav", 44100, 2, 16, false)), QStringLiteral("WAV 16-bit 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "aiff", 44100, 2, 16, false)), QStringLiteral("PCM 16-bit 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "pcm", 44100, 2, 16, false)), QStringLiteral("PCM 16-bit 44.1 kHz"));
        QCOMPARE(PlayLine::quality(PlayLine::measured({}, "adpcm", 8000, 1, 16, false)), QStringLiteral("8 kHz mono"));
        QCOMPARE(PlayLine::quality({{"codec", "adpcm_ima_wav"}, {"sampleRate", 8000}}), QStringLiteral("8 kHz"));
        QCOMPARE(PlayLine::quality({{"codec", "pcm_s16le"}, {"sampleRate", 96000}, {"lossless", true}}), QStringLiteral("WAV 96 kHz"));
    }
    void aUriLogsWithoutItsQuery() {
        QCOMPARE(redactUri(QStringLiteral("http://192.168.1.5:4533/rest/stream?id=1&u=me&t=abc&s=salt")),
                 QStringLiteral("http://192.168.1.5:4533/rest/stream?\u2026"));
        QCOMPARE(redactUri(QStringLiteral("https://me:pw@music.example.com/a.flac#t=3")),
                 QStringLiteral("https://music.example.com/a.flac"));
        QCOMPARE(redactUri(QStringLiteral("http://127.0.0.1:4100/s/ab12")), QStringLiteral("http://127.0.0.1:4100/s/ab12"));
        QCOMPARE(redactUri(QStringLiteral("file:///home/u/Music/a b.opus")), QStringLiteral("file:///home/u/Music/a b.opus"));
    }
    void aLogLineKeepsOnlyTheYouTubeIds() {
        QCOMPARE(redactUrisIn(QStringLiteral("at https://rr1---sn-x.googlevideo.com/videoplayback?expire=1&sig=AB&v=x end")),
                 QStringLiteral("at https://rr1---sn-x.googlevideo.com/videoplayback?\u2026 end"));
        QCOMPARE(redactUrisIn(QStringLiteral("https://m.youtube.com/watch?feature=share&v=abc")),
                 QStringLiteral("https://m.youtube.com/watch?v=abc&\u2026"));
        QCOMPARE(redactUrisIn(QStringLiteral("https://youtube.com/playlist?list=PLx")),
                 QStringLiteral("https://youtube.com/playlist?list=PLx"));
    }
};

QTEST_GUILESS_MAIN(TestPlayLine)
#include "tst_playline.moc"

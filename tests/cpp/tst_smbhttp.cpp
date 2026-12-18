#include <QtTest>

#include <cerrno>

#include "SmbHttp.h"

class TstSmbHttp : public QObject {
    Q_OBJECT
private slots:
    void requestLine() {
        smbhttp::Request r;
        QVERIFY(smbhttp::parseRequest("GET /tok/f/Band/01%20A%23.flac HTTP/1.1\r\nHost: x\r\nRange: bytes=10-\r\n\r\n", r));
        QCOMPARE(r.method, std::string("GET"));
        QCOMPARE(r.target, std::string("/tok/f/Band/01%20A%23.flac"));
        QCOMPARE(r.range, std::string("bytes=10-"));
        QVERIFY(smbhttp::parseRequest("HEAD /t/ls/ HTTP/1.0\r\nrange:  bytes=0-1 \r\n\r\n", r));
        QCOMPARE(r.method, std::string("HEAD"));
        QCOMPARE(r.range, std::string("bytes=0-1"));
        QVERIFY(!smbhttp::parseRequest("garbage\r\n\r\n", r));
    }

    void route() {
        smbhttp::Route r = smbhttp::route("/abc/f/Band/01%20A%23.flac", "abc");
        QCOMPARE(r.kind, smbhttp::Route::File);
        QCOMPARE(r.path, std::string("Band/01 A#.flac"));
        r = smbhttp::route("/abc/ls/%E3%83%86%E3%82%B9%E3%83%88", "abc");
        QCOMPARE(r.kind, smbhttp::Route::List);
        QCOMPARE(r.path, std::string("テスト"));
        QCOMPARE(smbhttp::route("/abc/ls/", "abc").kind, smbhttp::Route::List);
        QCOMPARE(smbhttp::route("/abc/ls/", "abc").path, std::string(""));
        QCOMPARE(smbhttp::route("/abd/f/x", "abc").kind, smbhttp::Route::Denied);
        QCOMPARE(smbhttp::route("/abc/x/y", "abc").kind, smbhttp::Route::Unknown);
        QCOMPARE(smbhttp::route("/abc/f/a%00b", "abc").kind, smbhttp::Route::Unknown);
        QCOMPARE(smbhttp::route("/abc/f/a/../../b", "abc").kind, smbhttp::Route::Unknown);
    }

    void ranges() {
        auto r = smbhttp::parseRange("bytes=10-19", 100);
        QCOMPARE(r.kind, smbhttp::Range::Part);
        QCOMPARE(r.first, uint64_t(10));
        QCOMPARE(r.last, uint64_t(19));
        r = smbhttp::parseRange("bytes=90-", 100);
        QCOMPARE(r.last, uint64_t(99));
        r = smbhttp::parseRange("bytes=50-500", 100);
        QCOMPARE(r.last, uint64_t(99));
        r = smbhttp::parseRange("bytes=-30", 100);
        QCOMPARE(r.first, uint64_t(70));
        QCOMPARE(r.last, uint64_t(99));
        QCOMPARE(smbhttp::parseRange("", 100).kind, smbhttp::Range::Whole);
        QCOMPARE(smbhttp::parseRange("bytes=0-1,5-6", 100).kind, smbhttp::Range::Whole);
        QCOMPARE(smbhttp::parseRange("bytes=100-", 100).kind, smbhttp::Range::Unsatisfiable);
        QCOMPARE(smbhttp::parseRange("bytes=20-10", 100).kind, smbhttp::Range::Unsatisfiable);
        QCOMPARE(smbhttp::parseRange("bytes=0-", 0).kind, smbhttp::Range::Unsatisfiable);
    }

    void listing() {
        std::vector<smbhttp::Entry> e{{"a \"b\"\\c\n", true, 0, 1700000000000ULL}, {"テ.flac", false, 12, 5}};
        QCOMPARE(smbhttp::listingJson(e),
                 std::string("[{\"name\":\"a \\\"b\\\"\\\\c\\n\",\"dir\":true,\"size\":0,\"mtime\":1700000000000},"
                             "{\"name\":\"テ.flac\",\"dir\":false,\"size\":12,\"mtime\":5}]"));
        QCOMPARE(smbhttp::listingJson({}), std::string("[]"));
    }

    void failures() {
        using smbhttp::classify;
        QCOMPARE(classify(-EACCES, "Session setup failed with (0xc000006d) STATUS_LOGON_FAILURE"), std::string("auth"));
        QCOMPARE(classify(-EINVAL, "STATUS_LOGON_FAILURE"), std::string("auth"));
        QCOMPARE(classify(-ECONNREFUSED, "connect failed"), std::string("unreachable"));
        QCOMPARE(classify(-ETIMEDOUT, ""), std::string("unreachable"));
        QCOMPARE(classify(-EHOSTUNREACH, ""), std::string("unreachable"));
        QCOMPARE(classify(-EIO, "Invalid address:nas  Can not resolve into IPv4/v6."), std::string("unreachable"));
        QCOMPARE(classify(-ENOENT, "STATUS_BAD_NETWORK_NAME"), std::string("noshare"));
        QCOMPARE(classify(-EINVAL, "Tree Connect failed with (0xc00000cc) STATUS_BAD_NETWORK_NAME"), std::string("noshare"));
        QCOMPARE(classify(-ENOENT, "STATUS_OBJECT_NAME_NOT_FOUND"), std::string("missing"));
        QCOMPARE(classify(-ENOMEM, ""), std::string("other"));
        QCOMPARE(smbhttp::statusFor("auth"), 403);
        QCOMPARE(smbhttp::statusFor("missing"), 404);
        QCOMPARE(smbhttp::statusFor("unreachable"), 502);
        QCOMPARE(smbhttp::statusFor("other"), 500);
    }
};

QTEST_GUILESS_MAIN(TstSmbHttp)
#include "tst_smbhttp.moc"

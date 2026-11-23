// CgroupReclaim.h: Memory: Low reclaims melo's own app group and nothing else.
#include <QHash>
#include <QTemporaryDir>
#include <QtTest>
#include "CgroupReclaim.h"

namespace {

constexpr qint64 kSelf = 1000;

// a fake cgroup mount: `path` with memory.reclaim, memory.current and cgroup.procs
void makeGroup(const QString& root, const QString& path, const QList<qint64>& procs, bool reclaimFile = true) {
    const QString dir = root + path;
    QDir().mkpath(dir);
    if (reclaimFile) { QFile f(dir + "/memory.reclaim"); QVERIFY(f.open(QIODevice::WriteOnly)); }
    QFile cur(dir + "/memory.current"); QVERIFY(cur.open(QIODevice::WriteOnly)); cur.write("1000\n");
    QFile p(dir + "/cgroup.procs"); QVERIFY(p.open(QIODevice::WriteOnly));
    for (qint64 pid : procs) p.write(QByteArray::number(pid) + '\n');
}

// 1001 and 1002 are melo's sidecar and its child; 4866 is a terminal's shell
qint64 parentOf(qint64 pid) {
    static const QHash<qint64, qint64> tree{{1001, kSelf}, {1002, 1001}, {kSelf, 4866}, {4866, 1}};
    return tree.value(pid, 0);
}

}  // namespace

class TestCgroupReclaim : public QObject {
    Q_OBJECT
private slots:
    void pathFromProcCgroup() {
        QCOMPARE(CgroupReclaim::pathFrom("0::/user.slice/app.slice/app-melo-1.scope\n"),
                 QStringLiteral("/user.slice/app.slice/app-melo-1.scope"));
        QCOMPARE(CgroupReclaim::pathFrom("12:memory:/user.slice\n1:name=systemd:/x\n"), QString());
    }
    void acceptsOwnAppGroup() {
        QTemporaryDir root;
        const QString path = "/user.slice/app.slice/app-melo-1000.scope";
        makeGroup(root.path(), path, {kSelf, 1001, 1002});
        const auto g = CgroupReclaim::check(root.path(), path, kSelf, parentOf);
        QVERIFY2(!g.dir.isEmpty(), qPrintable(g.why));
        QCOMPARE(g.dir, QDir::cleanPath(root.path() + path));
    }
    void acceptsDesktopService() {
        QTemporaryDir root;
        const QString path = "/user.slice/app.slice/app-melo@0123abcd.service";
        makeGroup(root.path(), path, {kSelf});
        QVERIFY(!CgroupReclaim::check(root.path(), path, kSelf, parentOf).dir.isEmpty());
    }
    void rejectsRoot() {
        QTemporaryDir root;
        makeGroup(root.path(), "", {kSelf});
        QVERIFY(CgroupReclaim::check(root.path(), "/", kSelf, parentOf).dir.isEmpty());
        QVERIFY(CgroupReclaim::check(root.path(), "", kSelf, parentOf).dir.isEmpty());
        QVERIFY(CgroupReclaim::check(root.path(), "/user.slice/..", kSelf, parentOf).dir.isEmpty());
    }
    void rejectsParentGroup() {
        QTemporaryDir root;
        makeGroup(root.path(), "/user.slice/app.slice", {kSelf});
        QVERIFY(CgroupReclaim::check(root.path(), "/user.slice/app.slice", kSelf, parentOf).dir.isEmpty());
    }
    void rejectsSharedGroup() {
        QTemporaryDir root;
        // a desktop-made app group that also holds the terminal's shell
        const QString path = "/user.slice/app.slice/app-org.kde.konsole-4787.scope";
        makeGroup(root.path(), path, {4866, kSelf, 1001});
        const auto g = CgroupReclaim::check(root.path(), path, kSelf, parentOf);
        QVERIFY(g.dir.isEmpty());
        QVERIFY(g.why.contains("4866"));
        // a terminal tab's own leaf is not an app group at all
        const QString tab = path + "/tab(4866).scope";
        makeGroup(root.path(), tab, {kSelf});
        QVERIFY(CgroupReclaim::check(root.path(), tab, kSelf, parentOf).dir.isEmpty());
    }
    void rejectsGroupWithoutMelo() {
        QTemporaryDir root;
        const QString path = "/user.slice/app.slice/app-melo-2000.scope";
        makeGroup(root.path(), path, {});
        QVERIFY(CgroupReclaim::check(root.path(), path, kSelf, parentOf).dir.isEmpty());
    }
    void rejectsMissingReclaimFile() {
        QTemporaryDir root;
        const QString path = "/user.slice/app.slice/app-melo-1000.scope";
        makeGroup(root.path(), path, {kSelf}, false);
        const auto g = CgroupReclaim::check(root.path(), path, kSelf, parentOf);
        QVERIFY(g.dir.isEmpty());
        QVERIFY(g.why.contains("memory.reclaim"));
    }
    void familyIsSelfAndDescendants() {
        // 4866 is melo's parent shell, 7 a stranger
        const auto f = CgroupReclaim::familyOf(kSelf, {4866, 1002, kSelf, 7, 1001}, parentOf);
        QCOMPARE(f, (QList<qint64>{kSelf, 1002, 1001}));
    }
    void stepsDownToFloor() {
        constexpr qint64 MB = 1 << 20;
        QCOMPARE(CgroupReclaim::nextStep(400 * MB, 220 * MB), 32 * MB);
        QCOMPARE(CgroupReclaim::nextStep(230 * MB, 220 * MB), 10 * MB);
        QCOMPARE(CgroupReclaim::nextStep(220 * MB, 220 * MB), 0);
        QCOMPARE(CgroupReclaim::nextStep(100 * MB, 220 * MB), 0);
    }
};

QTEST_GUILESS_MAIN(TestCgroupReclaim)
#include "tst_cgroupreclaim.moc"

// melo-plugin-box: starts a plugin's Node process inside a kernel sandbox.
//
//   melo-plugin-box [--raw-network] [--read DIR]... [--write DIR]... -- NODE ARGS...
//   melo-plugin-box --probe
//
// In order: close every fd above 3, no_new_privs, Landlock (when the kernel
// has it), a seccomp filter, exec. Exit 111: the sandbox could not be applied
// and nothing ran. Exit 127: the program could not be started.
//
// The seccomp filter is a denylist: Node comes from the system, a download or
// the AppImage, and an allowlist would break on a Node update. The denied
// calls are the ones that leave the process.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>

#ifndef __x86_64__
#error "melo-plugin-box: x86_64 only; add this architecture's syscall numbers first"
#endif

// x86_64 syscall numbers, fixed by the ABI; old headers lack the newer ones.
enum {
    NR_socket = 41, NR_connect = 42, NR_accept = 43, NR_sendto = 44, NR_bind = 49, NR_listen = 50,
    NR_clone = 56, NR_kill = 62, NR_ptrace = 101, NR_rt_sigqueueinfo = 129, NR_tkill = 200,
    NR_tgkill = 234, NR_add_key = 248, NR_request_key = 249, NR_keyctl = 250, NR_unshare = 272,
    NR_accept4 = 288, NR_rt_tgsigqueueinfo = 297, NR_perf_event_open = 298, NR_sendmmsg = 307,
    NR_setns = 308, NR_process_vm_readv = 310, NR_process_vm_writev = 311, NR_kcmp = 312,
    NR_seccomp = 317, NR_bpf = 321, NR_userfaultfd = 323, NR_pidfd_send_signal = 424,
    NR_io_uring_setup = 425, NR_io_uring_enter = 426, NR_io_uring_register = 427,
    NR_clone3 = 435, NR_close_range = 436, NR_pidfd_getfd = 438,
    NR_landlock_create_ruleset = 444, NR_landlock_add_rule = 445, NR_landlock_restrict_self = 446,
};
#define X32_BIT 0x40000000u
// CLONE_NEWNS | NEWCGROUP | NEWUTS | NEWIPC | NEWUSER | NEWPID | NEWNET
#define CLONE_NS_MASK 0x7E020000u

// --- Landlock (uapi copied so old headers build; sizes are ABI) ---
struct ll_ruleset_attr { uint64_t handled_access_fs, handled_access_net, scoped; };
struct ll_path_beneath { uint64_t allowed_access; int32_t parent_fd; } __attribute__((packed));
#define LL_RULE_PATH_BENEATH 1
#define LL_CREATE_RULESET_VERSION 1u
#define FS_EXECUTE      (1ull << 0)
#define FS_WRITE_FILE   (1ull << 1)
#define FS_READ_FILE    (1ull << 2)
#define FS_READ_DIR     (1ull << 3)
#define FS_REMOVE_DIR   (1ull << 4)
#define FS_REMOVE_FILE  (1ull << 5)
#define FS_MAKE_CHAR    (1ull << 6)
#define FS_MAKE_DIR     (1ull << 7)
#define FS_MAKE_REG     (1ull << 8)
#define FS_MAKE_SOCK    (1ull << 9)
#define FS_MAKE_FIFO    (1ull << 10)
#define FS_MAKE_BLOCK   (1ull << 11)
#define FS_MAKE_SYM     (1ull << 12)
#define FS_REFER        (1ull << 13)
#define FS_TRUNCATE     (1ull << 14)
#define FS_IOCTL_DEV    (1ull << 15)
#define FS_RESOLVE_UNIX (1ull << 16)
#define NET_BIND_TCP    (1ull << 0)
#define NET_CONNECT_TCP (1ull << 1)
#define NET_BIND_UDP    (1ull << 2)
#define NET_SEND_UDP    (1ull << 3)
#define SCOPE_ABSTRACT_UNIX (1ull << 0)
#define SCOPE_SIGNAL        (1ull << 1)

#define FS_READ  (FS_EXECUTE | FS_READ_FILE | FS_READ_DIR)
#define FS_WRITE (FS_READ | FS_WRITE_FILE | FS_REMOVE_DIR | FS_REMOVE_FILE | FS_MAKE_DIR | FS_MAKE_REG \
                  | FS_MAKE_SYM | FS_REFER | FS_TRUNCATE)
// rights that apply to a file rather than a directory
#define FS_FILE_RIGHTS (FS_EXECUTE | FS_WRITE_FILE | FS_READ_FILE | FS_TRUNCATE | FS_IOCTL_DEV)

#define EXIT_BOX 111
#define EXIT_EXEC 127

// What Node needs to load and run, beside its own install: the loader, libraries,
// TLS and time zone configuration, and the harmless devices.
static const char* const system_read[] = {
    "/usr", "/lib", "/lib64", "/etc/ld.so.cache", "/etc/localtime", "/etc/ssl", "/etc/pki",
    "/etc/crypto-policies", "/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", NULL,
};

static void die(const char* what, int err) {
    fprintf(stderr, "melo-plugin-box: %s: %s\n", what, strerror(err));
    _exit(EXIT_BOX);
}

static long ll_abi(void) {
    long abi = syscall(NR_landlock_create_ruleset, NULL, 0, LL_CREATE_RULESET_VERSION);
    return abi < 0 ? 0 : abi;
}

static uint64_t fs_handled(long abi) {
    uint64_t m = (FS_MAKE_SYM << 1) - 1;  // ABI 1: bits 0..12
    if (abi >= 2) m |= FS_REFER;
    if (abi >= 3) m |= FS_TRUNCATE;
    if (abi >= 5) m |= FS_IOCTL_DEV;
    if (abi >= 9) m |= FS_RESOLVE_UNIX;
    return m;
}

// 0 on success or when the path does not exist; an errno otherwise.
static int ll_allow(int ruleset, const char* path, uint64_t access, uint64_t handled) {
    int fd = open(path, O_PATH | O_CLOEXEC);
    if (fd < 0) return errno == ENOENT || errno == ENOTDIR ? 0 : errno;
    struct ll_path_beneath rule = { .allowed_access = access & handled, .parent_fd = fd };
    // a file takes only file rights
    int dirfd = openat(fd, ".", O_PATH | O_CLOEXEC | O_DIRECTORY);
    if (dirfd >= 0) close(dirfd); else rule.allowed_access &= FS_FILE_RIGHTS;
    int rc = (int)syscall(NR_landlock_add_rule, ruleset, LL_RULE_PATH_BENEATH, &rule, 0);
    int err = errno;
    close(fd);
    return rc ? err : 0;
}

struct opts {
    int raw_network;
    const char* reads[64]; int nreads;
    const char* writes[16]; int nwrites;
};

// Returns the ABI applied, 0 when the kernel has no Landlock; exits on failure.
static long apply_landlock(const struct opts* o) {
    long abi = ll_abi();
    if (abi < 1) return 0;
    struct ll_ruleset_attr attr = { .handled_access_fs = fs_handled(abi) };
    size_t size = offsetof(struct ll_ruleset_attr, handled_access_net);
    if (abi >= 4) {
        size = offsetof(struct ll_ruleset_attr, scoped);
        if (!o->raw_network) attr.handled_access_net = NET_BIND_TCP | NET_CONNECT_TCP;
        if (!o->raw_network && abi >= 10) attr.handled_access_net |= NET_BIND_UDP | NET_SEND_UDP;
    }
    if (abi >= 6) {
        size = sizeof attr;
        attr.scoped = SCOPE_ABSTRACT_UNIX | SCOPE_SIGNAL;
    }
    int rs = (int)syscall(NR_landlock_create_ruleset, &attr, size, 0);
    if (rs < 0) die("landlock ruleset", errno);
    int err;
    for (const char* const* p = system_read; *p; p++)
        if ((err = ll_allow(rs, *p, FS_READ, attr.handled_access_fs))) die(*p, err);
    for (int i = 0; i < o->nreads; i++)
        if ((err = ll_allow(rs, o->reads[i], FS_READ, attr.handled_access_fs))) die(o->reads[i], err);
    for (int i = 0; i < o->nwrites; i++)
        if ((err = ll_allow(rs, o->writes[i], FS_WRITE, attr.handled_access_fs))) die(o->writes[i], err);
    if (syscall(NR_landlock_restrict_self, rs, 0)) die("landlock", errno);
    close(rs);
    return abi;
}

// --- seccomp ---
#define MAX_FILTER 128
struct prog { struct sock_filter f[MAX_FILTER]; unsigned short n; };
static void emit(struct prog* p, struct sock_filter s) {
    if (p->n >= MAX_FILTER) { fprintf(stderr, "melo-plugin-box: filter too long\n"); _exit(EXIT_BOX); }
    p->f[p->n++] = s;
}
#define LD(field) emit(p, (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field)))
#define LD_ARG0() emit(p, (struct sock_filter)BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])))
#define RET(v) emit(p, (struct sock_filter)BPF_STMT(BPF_RET | BPF_K, (v)))
#define JEQ(k, t, f) emit(p, (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (k), (t), (f)))
#define JGE(k, t, f) emit(p, (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, (k), (t), (f)))
#define JSET(k, t, f) emit(p, (struct sock_filter)BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, (k), (t), (f)))
#define ERRNO(e) (SECCOMP_RET_ERRNO | ((e) & SECCOMP_RET_DATA))

// nr -> return errno; the accumulator holds nr
static void deny(struct prog* p, unsigned nr, int e) { JEQ(nr, 0, 1); RET(ERRNO(e)); }

// nr -> allowed only when the low word of arg 0 is `pid`; reloads nr after
static void own_pid_only(struct prog* p, unsigned nr, uint32_t pid) {
    JEQ(nr, 0, 4);
    LD_ARG0();
    JEQ(pid, 0, 1);
    RET(SECCOMP_RET_ALLOW);
    RET(ERRNO(EPERM));
}

static uint32_t kill_action(void) {
    uint32_t a = SECCOMP_RET_KILL_PROCESS;
    // SECCOMP_GET_ACTION_AVAIL and KILL_PROCESS arrived in 4.14
    if (syscall(NR_seccomp, 2 /* SECCOMP_GET_ACTION_AVAIL */, 0, &a) == 0) return SECCOMP_RET_KILL_PROCESS;
    return SECCOMP_RET_KILL;
}

static void build_filter(struct prog* p, int raw_network, uint32_t pid) {
    p->n = 0;
    uint32_t kill = kill_action();
    LD(arch);
    JEQ(AUDIT_ARCH_X86_64, 1, 0);
    RET(kill);
    LD(nr);
    JGE(X32_BIT, 0, 1);
    RET(kill);
    if (raw_network) {
        // AF_INET and AF_INET6 only: no Unix, netlink or packet sockets
        JEQ(NR_socket, 0, 5);
        LD_ARG0();
        JEQ(AF_INET, 2, 0);
        JEQ(AF_INET6, 1, 0);
        RET(ERRNO(EACCES));
        RET(SECCOMP_RET_ALLOW);
    } else {
        static const unsigned net[] = { NR_socket, NR_connect, NR_bind, NR_listen, NR_accept, NR_accept4,
                                        NR_sendto, NR_sendmmsg };
        for (size_t i = 0; i < sizeof net / sizeof *net; i++) deny(p, net[i], EACCES);
    }
    // io_uring performs socket calls this filter never sees; ENOSYS is what an old kernel says
    deny(p, NR_io_uring_setup, ENOSYS);
    deny(p, NR_io_uring_enter, ENOSYS);
    deny(p, NR_io_uring_register, ENOSYS);
    // clone3 hides its flags behind a pointer; glibc falls back to clone on ENOSYS
    deny(p, NR_clone3, ENOSYS);
    static const unsigned perm[] = { NR_ptrace, NR_process_vm_readv, NR_process_vm_writev, NR_pidfd_getfd,
                                     NR_pidfd_send_signal, NR_kcmp, NR_unshare, NR_setns, NR_bpf,
                                     NR_userfaultfd, NR_add_key, NR_keyctl, NR_request_key,
                                     NR_perf_event_open };
    for (size_t i = 0; i < sizeof perm / sizeof *perm; i++) deny(p, perm[i], EPERM);
    // clone into new namespaces
    JEQ(NR_clone, 0, 4);
    LD_ARG0();
    JSET(CLONE_NS_MASK, 0, 1);
    RET(ERRNO(EPERM));
    RET(SECCOMP_RET_ALLOW);
    // signals: this process only (exec keeps the pid)
    own_pid_only(p, NR_kill, pid);
    own_pid_only(p, NR_tkill, pid);
    own_pid_only(p, NR_tgkill, pid);
    own_pid_only(p, NR_rt_sigqueueinfo, pid);
    own_pid_only(p, NR_rt_tgsigqueueinfo, pid);
    RET(SECCOMP_RET_ALLOW);
}

static int apply_seccomp(int raw_network) {
    static struct prog p;
    build_filter(&p, raw_network, (uint32_t)getpid());
    struct sock_fprog fp = { .len = p.n, .filter = p.f };
    if (syscall(NR_seccomp, SECCOMP_SET_MODE_FILTER, 0, &fp) == 0) return 0;
    // seccomp() arrived in 3.17; the prctl form works from 3.5
    if (errno == ENOSYS && prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &fp, 0, 0) == 0) return 0;
    return errno;
}

static void close_above_3(void) {
    if (syscall(NR_close_range, 4u, ~0u, 0) == 0) return;
    struct rlimit rl;
    long max = getrlimit(RLIMIT_NOFILE, &rl) == 0 && rl.rlim_cur != RLIM_INFINITY ? (long)rl.rlim_cur : 65536;
    for (long fd = 4; fd < max; fd++) close((int)fd);
}

// --- probe ---
struct check { const char* name; long expect; };  // expect: 0 = succeeds, else that errno

static long try_call(int which) {
    long r;
    switch (which) {
    case 0: r = syscall(NR_socket, AF_INET, SOCK_STREAM, 0); break;
    case 1: r = syscall(NR_socket, AF_INET6, SOCK_DGRAM, 0); break;
    case 2: r = syscall(NR_socket, AF_UNIX, SOCK_STREAM, 0); break;
    case 3: r = syscall(NR_socket, AF_NETLINK, SOCK_RAW, 0); break;
    case 4: r = syscall(NR_connect, 0, NULL, 0); break;
    case 5: r = syscall(NR_io_uring_setup, 1, NULL); break;
    case 6: r = syscall(NR_ptrace, 0 /* PTRACE_TRACEME */, 0, 0, 0); break;
    case 7: r = syscall(NR_process_vm_readv, getppid(), NULL, 0, NULL, 0, 0); break;
    case 8: r = syscall(NR_kill, getppid(), 0); break;
    case 9: r = syscall(NR_tgkill, getppid(), getppid(), 0); break;
    case 10: r = syscall(NR_kill, getpid(), 0); break;
    case 11: r = syscall(NR_unshare, 0x10000000 /* CLONE_NEWUSER */); break;
    case 12: r = syscall(NR_clone3, NULL, 0); break;
    case 13: r = syscall(NR_bpf, 0, NULL, 0); break;
    case 14: r = syscall(NR_keyctl, 0, 0, 0, 0, 0); break;
    case 15: r = syscall(NR_kill, -1, 0); break;
    default: return -1;
    }
    if (r >= 0) { if (which <= 3) close((int)r); return 0; }
    return errno;
}

static const char* const call_names[] = {
    "socket(AF_INET)", "socket(AF_INET6)", "socket(AF_UNIX)", "socket(AF_NETLINK)", "connect",
    "io_uring_setup", "ptrace", "process_vm_readv", "kill(parent)", "tgkill(parent)", "kill(self)",
    "unshare(NEWUSER)", "clone3", "bpf", "keyctl", "kill(-1)",
};
#define NCALLS 16

static const char* err_name(long e) {
    switch (e) {
    case 0: return "ok"; case EACCES: return "EACCES"; case EPERM: return "EPERM";
    case ENOSYS: return "ENOSYS"; default: return strerror((int)e);
    }
}

// Runs every call in a child under the filter; returns the number of wrong results.
static int probe_mode(int raw) {
    int fds[2];
    if (pipe(fds)) return 1;
    pid_t c = fork();
    if (c == 0) {
        close(fds[0]);
        long res[NCALLS];
        if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || apply_seccomp(raw)) _exit(EXIT_BOX);
        for (int i = 0; i < NCALLS; i++) res[i] = try_call(i);
        if (write(fds[1], res, sizeof res) != (ssize_t)sizeof res) _exit(1);
        _exit(0);
    }
    close(fds[1]);
    long res[NCALLS];
    ssize_t got = read(fds[0], res, sizeof res);
    close(fds[0]);
    int status = 0;
    waitpid(c, &status, 0);
    if (got != (ssize_t)sizeof res) {
        printf("seccomp%s: unavailable (exit %d)\n", raw ? " raw-network" : "", WEXITSTATUS(status));
        return -1;
    }
    // what each call must return under the filter
    const long want_box[NCALLS] = { EACCES, EACCES, EACCES, EACCES, EACCES, ENOSYS, EPERM, EPERM, EPERM,
                                    EPERM, 0, EPERM, ENOSYS, EPERM, EPERM, EPERM };
    long want[NCALLS];
    memcpy(want, want_box, sizeof want);
    if (raw) { want[0] = 0; want[1] = 0; want[4] = EBADF; }
    int bad = 0;
    printf("seccomp%s:", raw ? " raw-network" : "");
    for (int i = 0; i < NCALLS; i++) {
        // connect(0, NULL, 0) on stdin: ENOTSOCK or EBADF when allowed
        int ok = res[i] == want[i] || (raw && i == 4 && res[i] != EACCES);
        if (!ok) bad++;
        printf(" %s=%s%s", call_names[i], err_name(res[i]), ok ? "" : "(WRONG)");
    }
    printf("\n");
    return bad;
}

static int probe_landlock(void) {
    long abi = ll_abi();
    if (abi < 1) { printf("landlock: unavailable\n"); return 0; }
    pid_t c = fork();
    if (c == 0) {
        struct opts o = { 0 };
        o.reads[o.nreads++] = "/proc/self";  // anything; /etc/hostname must stay unreadable
        if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) _exit(EXIT_BOX);
        apply_landlock(&o);
        int fd = open("/etc/hostname", O_RDONLY);
        int fd2 = open("/usr/bin", O_RDONLY | O_DIRECTORY);
        _exit(fd < 0 && errno == EACCES && fd2 >= 0 ? 0 : 1);
    }
    int status = 0;
    waitpid(c, &status, 0);
    int ok = WIFEXITED(status) && WEXITSTATUS(status) == 0;
    printf("landlock: abi %ld%s\n", abi, ok ? "" : " (WRONG: did not restrict)");
    return ok ? 0 : 1;
}

static int probe(void) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    int a = probe_mode(0);
    if (a < 0) return EXIT_BOX;
    int b = probe_mode(1);
    if (b < 0) return EXIT_BOX;
    int c = probe_landlock();
    int bad = a + b + c;
    printf("%s\n", bad ? "melo-plugin-box: FAIL" : "melo-plugin-box: ok");
    return bad ? 1 : 0;
}

static void usage(void) {
    fprintf(stderr, "usage: melo-plugin-box [--raw-network] [--read DIR]... [--write DIR]... -- PROGRAM ARGS...\n"
                    "       melo-plugin-box --probe\n");
    _exit(2);
}

int main(int argc, char** argv) {
    if (argc == 2 && strcmp(argv[1], "--probe") == 0) return probe();
    struct opts o = { 0 };
    int i = 1;
    for (; i < argc; i++) {
        if (strcmp(argv[i], "--") == 0) { i++; break; }
        if (strcmp(argv[i], "--raw-network") == 0) o.raw_network = 1;
        else if (strcmp(argv[i], "--read") == 0 && i + 1 < argc) {
            if (o.nreads >= (int)(sizeof o.reads / sizeof *o.reads)) usage();
            o.reads[o.nreads++] = argv[++i];
        } else if (strcmp(argv[i], "--write") == 0 && i + 1 < argc) {
            if (o.nwrites >= (int)(sizeof o.writes / sizeof *o.writes)) usage();
            o.writes[o.nwrites++] = argv[++i];
        } else usage();
    }
    if (i >= argc) usage();

    close_above_3();
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) die("no_new_privs", errno);
    apply_landlock(&o);
    int err = apply_seccomp(o.raw_network);
    if (err) die("seccomp", err);
    execv(argv[i], argv + i);
    fprintf(stderr, "melo-plugin-box: %s: %s\n", argv[i], strerror(errno));
    return EXIT_EXEC;
}

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/random.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cstdint>
#include <ctime>
#include <smb2/smb2.h>
#include <smb2/libsmb2.h>

#include <algorithm>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "SmbHttp.h"

namespace {

struct Login { std::string server, share, user, password, domain; };
Login login;
std::string token;

constexpr int TIMEOUT_S = 20;
constexpr uint32_t CHUNK = 1 << 20;

struct Failure { std::string cls, message; };

Failure opFailure(smb2_context* c, bool& healthy) {
    uint32_t nt = uint32_t(smb2_get_nterror(c));
    std::string msg = smb2_get_error(c);
    healthy = nt != 0;
    if (!nt) return {"unreachable", msg};
    return {smbhttp::classify(-nterror_to_errno(nt), msg + " " + nterror_to_str(nt)), msg};
}

smb2_context* connect(Failure& f) {
    smb2_context* c = smb2_init_context();
    if (!c) { f = {"other", "out of memory"}; return nullptr; }
    smb2_set_timeout(c, TIMEOUT_S);
    smb2_set_security_mode(c, SMB2_NEGOTIATE_SIGNING_ENABLED);
    if (!login.password.empty()) {
        smb2_set_authentication(c, SMB2_SEC_NTLMSSP);
        smb2_set_password(c, login.password.c_str());
    }
    if (!login.domain.empty()) smb2_set_domain(c, login.domain.c_str());
    if (!login.user.empty()) smb2_set_user(c, login.user.c_str());
    int r = smb2_connect_share(c, login.server.c_str(), login.share.c_str(),
                               login.user.empty() ? nullptr : login.user.c_str());
    if (r < 0) {
        std::string msg = smb2_get_error(c);
        f = {smbhttp::classify(r, msg), msg};
        smb2_destroy_context(c);
        return nullptr;
    }
    return c;
}

std::mutex poolLock;
std::vector<smb2_context*> pool;

smb2_context* take(Failure& f) {
    {
        std::lock_guard<std::mutex> g(poolLock);
        if (!pool.empty()) { smb2_context* c = pool.back(); pool.pop_back(); return c; }
    }
    return connect(f);
}

void give(smb2_context* c, bool healthy) {
    if (!healthy) { smb2_disconnect_share(c); smb2_destroy_context(c); return; }
    std::lock_guard<std::mutex> g(poolLock);
    pool.push_back(c);
}

bool sendAll(int fd, const char* p, size_t n) {
    while (n) {
        ssize_t w = ::send(fd, p, n, MSG_NOSIGNAL);
        if (w <= 0) return false;
        p += w;
        n -= size_t(w);
    }
    return true;
}

const char* reason(int status) {
    switch (status) {
    case 200: return "OK";
    case 206: return "Partial Content";
    case 400: return "Bad Request";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 416: return "Range Not Satisfiable";
    case 502: return "Bad Gateway";
    default: return "Internal Server Error";
    }
}

void reply(int fd, int status, const std::string& type, const std::string& body, bool head,
           const std::string& extra = {}) {
    std::string h = "HTTP/1.1 " + std::to_string(status) + " " + reason(status) + "\r\nContent-Type: " + type +
                    "\r\nContent-Length: " + std::to_string(body.size()) + "\r\n" + extra + "Connection: close\r\n\r\n";
    if (!head) h += body;
    sendAll(fd, h.data(), h.size());
}

void fail(int fd, const Failure& f, bool head) {
    reply(fd, smbhttp::statusFor(f.cls), "text/plain; charset=utf-8", f.cls + " " + f.message + "\n", head);
}

bool listFolder(int fd, smb2_context* c, const std::string& path, bool head) {
    smb2dir* d = smb2_opendir(c, path.c_str());
    if (!d) {
        bool healthy;
        fail(fd, opFailure(c, healthy), head);
        return healthy;
    }
    std::vector<smbhttp::Entry> out;
    while (smb2dirent* e = smb2_readdir(c, d)) {
        if (!std::strcmp(e->name, ".") || !std::strcmp(e->name, "..")) continue;
        bool dir = e->st.smb2_type == SMB2_TYPE_DIRECTORY;
        if (!dir && e->st.smb2_type != SMB2_TYPE_FILE) continue;
        out.push_back({e->name, dir, dir ? 0 : e->st.smb2_size,
                       e->st.smb2_mtime * 1000 + e->st.smb2_mtime_nsec / 1000000});
    }
    smb2_closedir(c, d);
    reply(fd, 200, "application/json", smbhttp::listingJson(out), head);
    return true;
}

bool sendFile(int fd, smb2_context* c, const std::string& path, const std::string& range, bool head) {
    smb2fh* fh = smb2_open(c, path.c_str(), O_RDONLY);
    if (!fh) {
        bool healthy;
        fail(fd, opFailure(c, healthy), head);
        return healthy;
    }
    smb2_stat_64 st{};
    if (smb2_fstat(c, fh, &st) < 0) {
        bool healthy;
        Failure f = opFailure(c, healthy);
        smb2_close(c, fh);
        fail(fd, f, head);
        return healthy;
    }
    const uint64_t size = st.smb2_size;
    smbhttp::Range r = smbhttp::parseRange(range, size);
    if (r.kind == smbhttp::Range::Unsatisfiable) {
        smb2_close(c, fh);
        reply(fd, 416, "text/plain", "", head, "Content-Range: bytes */" + std::to_string(size) + "\r\n");
        return true;
    }
    uint64_t first = r.kind == smbhttp::Range::Part ? r.first : 0;
    uint64_t last = r.kind == smbhttp::Range::Part ? r.last : (size ? size - 1 : 0);
    uint64_t length = size ? last - first + 1 : 0;
    std::string h = std::string("HTTP/1.1 ") + (r.kind == smbhttp::Range::Part ? "206 Partial Content" : "200 OK") +
                    "\r\nContent-Type: application/octet-stream\r\nAccept-Ranges: bytes\r\nContent-Length: " +
                    std::to_string(length) + "\r\n";
    if (r.kind == smbhttp::Range::Part)
        h += "Content-Range: bytes " + std::to_string(first) + "-" + std::to_string(last) + "/" + std::to_string(size) + "\r\n";
    h += "Connection: close\r\n\r\n";
    bool ok = sendAll(fd, h.data(), h.size());
    bool healthy = true;
    if (ok && !head) {
        uint32_t chunk = std::min<uint32_t>(CHUNK, smb2_get_max_read_size(c) ? smb2_get_max_read_size(c) : 65536);
        std::vector<uint8_t> buf(chunk);
        for (uint64_t at = first; at <= last && length;) {
            uint32_t want = uint32_t(std::min<uint64_t>(chunk, last - at + 1));
            int n = smb2_pread(c, fh, buf.data(), want, at);
            if (n < 0) { healthy = false; break; }
            if (n == 0) break;
            if (!sendAll(fd, reinterpret_cast<const char*>(buf.data()), size_t(n))) break;
            at += uint64_t(n);
        }
    }
    smb2_close(c, fh);
    return healthy;
}

void serve(int fd) {
    std::string head;
    char b[4096];
    while (head.find("\r\n\r\n") == std::string::npos && head.size() < 16384) {
        ssize_t n = ::recv(fd, b, sizeof b, 0);
        if (n <= 0) { ::close(fd); return; }
        head.append(b, size_t(n));
    }
    smbhttp::Request req;
    if (!smbhttp::parseRequest(head, req)) { reply(fd, 400, "text/plain", "", false); ::close(fd); return; }
    bool isHead = req.method == "HEAD";
    if (req.method != "GET" && !isHead) { reply(fd, 405, "text/plain", "", false); ::close(fd); return; }
    smbhttp::Route rt = smbhttp::route(req.target, token);
    if (rt.kind == smbhttp::Route::Denied) { reply(fd, 403, "text/plain", "", isHead); ::close(fd); return; }
    if (rt.kind == smbhttp::Route::Unknown) { reply(fd, 404, "text/plain", "", isHead); ::close(fd); return; }
    Failure f;
    smb2_context* c = take(f);
    if (!c) { fail(fd, f, isHead); ::close(fd); return; }
    bool healthy = rt.kind == smbhttp::Route::List ? listFolder(fd, c, rt.path, isHead)
                                                   : sendFile(fd, c, rt.path, req.range, isHead);
    give(c, healthy);
    ::close(fd);
}

std::string newToken() {
    unsigned char raw[16];
    if (getrandom(raw, sizeof raw, 0) != sizeof raw) return {};
    std::string t;
    char h[3];
    for (unsigned char x : raw) { std::snprintf(h, sizeof h, "%02x", x); t += h; }
    return t;
}

}

int main() {
    std::signal(SIGPIPE, SIG_IGN);
    std::string* fields[] = {&login.server, &login.share, &login.user, &login.password, &login.domain};
    char* line = nullptr;
    size_t cap = 0;
    for (std::string* f : fields) {
        ssize_t n = ::getline(&line, &cap, stdin);
        if (n < 0) break;
        *f = std::string(line, size_t(n));
        while (!f->empty() && (f->back() == '\n' || f->back() == '\r')) f->pop_back();
    }
    if (login.server.empty() || login.share.empty()) {
        std::printf("error other no server or share\n");
        return 1;
    }
    token = newToken();
    Failure f;
    smb2_context* first = connect(f);
    if (!first) {
        std::printf("error %s %s\n", f.cls.c_str(), f.message.c_str());
        return 1;
    }
    give(first, true);

    int s = ::socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t len = sizeof a;
    if (s < 0 || token.empty() || ::bind(s, reinterpret_cast<sockaddr*>(&a), sizeof a) < 0 || ::listen(s, 16) < 0 ||
        ::getsockname(s, reinterpret_cast<sockaddr*>(&a), &len) < 0) {
        std::printf("error other %s\n", std::strerror(errno));
        return 1;
    }
    std::printf("ready %u %s\n", unsigned(ntohs(a.sin_port)), token.c_str());
    std::fflush(stdout);

    std::thread([s] {
        for (;;) {
            int fd = ::accept4(s, nullptr, nullptr, SOCK_CLOEXEC);
            if (fd < 0) { if (errno == EINTR || errno == ECONNABORTED) continue; break; }
            std::thread(serve, fd).detach();
        }
    }).detach();

    while (::getline(&line, &cap, stdin) >= 0) {}
    std::_Exit(0);
}

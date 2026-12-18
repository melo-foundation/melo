#pragma once

#include <cctype>
#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

namespace smbhttp {

struct Request { std::string method, target, range; };

inline std::string trim(const std::string& s) {
    size_t a = s.find_first_not_of(" \t"), b = s.find_last_not_of(" \t");
    return a == std::string::npos ? std::string() : s.substr(a, b - a + 1);
}

inline bool iequals(const std::string& a, const char* b) {
    size_t n = 0;
    for (; b[n]; ++n)
        if (n >= a.size() || std::tolower(static_cast<unsigned char>(a[n])) != b[n]) return false;
    return n == a.size();
}

inline bool parseRequest(const std::string& head, Request& r) {
    r = {};
    size_t eol = head.find("\r\n");
    std::string line = head.substr(0, eol);
    size_t s1 = line.find(' '), s2 = line.find(' ', s1 == std::string::npos ? s1 : s1 + 1);
    if (s1 == std::string::npos || s2 == std::string::npos || line.compare(s2 + 1, 5, "HTTP/") != 0) return false;
    r.method = line.substr(0, s1);
    r.target = line.substr(s1 + 1, s2 - s1 - 1);
    for (size_t at = eol; at != std::string::npos && at + 2 < head.size();) {
        size_t next = head.find("\r\n", at + 2);
        std::string h = head.substr(at + 2, next == std::string::npos ? std::string::npos : next - at - 2);
        size_t colon = h.find(':');
        if (colon != std::string::npos && iequals(trim(h.substr(0, colon)), "range")) r.range = trim(h.substr(colon + 1));
        at = next;
    }
    return !r.method.empty() && !r.target.empty() && r.target[0] == '/';
}

inline int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

inline bool percentDecode(const std::string& in, std::string& out) {
    out.clear();
    for (size_t i = 0; i < in.size(); ++i) {
        char c = in[i];
        if (c == '%') {
            if (i + 2 >= in.size()) return false;
            int h = hexval(in[i + 1]), l = hexval(in[i + 2]);
            if (h < 0 || l < 0) return false;
            c = static_cast<char>(h * 16 + l);
            i += 2;
        }
        if (c == '\0') return false;
        out += c;
    }
    return true;
}

struct Route {
    enum Kind { Unknown, Denied, List, File } kind = Unknown;
    std::string path;
};

inline Route route(const std::string& target, const std::string& token) {
    Route r;
    std::string t = target.substr(0, target.find('?'));
    if (t.compare(0, token.size() + 2, "/" + token + "/") != 0) { r.kind = Route::Denied; return r; }
    std::string rest = t.substr(token.size() + 2), raw;
    Route::Kind kind;
    if (rest.compare(0, 3, "ls/") == 0) { kind = Route::List; raw = rest.substr(3); }
    else if (rest.compare(0, 2, "f/") == 0) { kind = Route::File; raw = rest.substr(2); }
    else return r;
    if (!percentDecode(raw, r.path)) { r.path.clear(); return r; }
    for (size_t a = 0; a <= r.path.size();) {
        size_t b = r.path.find('/', a);
        if (r.path.compare(a, (b == std::string::npos ? r.path.size() : b) - a, "..") == 0 &&
            (b == std::string::npos ? r.path.size() : b) - a == 2) { r.path.clear(); return r; }
        if (b == std::string::npos) break;
        a = b + 1;
    }
    while (!r.path.empty() && r.path.back() == '/') r.path.pop_back();
    while (!r.path.empty() && r.path.front() == '/') r.path.erase(0, 1);
    if (kind == Route::File && r.path.empty()) return r;
    r.kind = kind;
    return r;
}

struct Range {
    enum Kind { Whole, Part, Unsatisfiable } kind = Whole;
    uint64_t first = 0, last = 0;
};

inline bool digits(const std::string& s, uint64_t& v) {
    if (s.empty() || s.size() > 19) return false;
    v = 0;
    for (char c : s) { if (c < '0' || c > '9') return false; v = v * 10 + uint64_t(c - '0'); }
    return true;
}

inline Range parseRange(const std::string& h, uint64_t size) {
    Range r;
    if (h.compare(0, 6, "bytes=") != 0 || h.find(',') != std::string::npos) return r;
    std::string spec = trim(h.substr(6));
    size_t dash = spec.find('-');
    if (dash == std::string::npos) return r;
    std::string a = spec.substr(0, dash), b = spec.substr(dash + 1);
    uint64_t x = 0, y = 0;
    if (a.empty()) {
        if (!digits(b, y)) return r;
        if (y == 0 || size == 0) { r.kind = Range::Unsatisfiable; return r; }
        r.kind = Range::Part;
        r.first = y >= size ? 0 : size - y;
        r.last = size - 1;
        return r;
    }
    if (!digits(a, x) || (!b.empty() && !digits(b, y))) return r;
    if (x >= size || (!b.empty() && y < x)) { r.kind = Range::Unsatisfiable; return r; }
    r.kind = Range::Part;
    r.first = x;
    r.last = b.empty() || y >= size ? size - 1 : y;
    return r;
}

struct Entry { std::string name; bool dir; uint64_t size, mtimeMs; };

inline std::string jsonString(const std::string& s) {
    std::string o = "\"";
    for (unsigned char c : s) {
        switch (c) {
        case '"': o += "\\\""; break;
        case '\\': o += "\\\\"; break;
        case '\n': o += "\\n"; break;
        case '\r': o += "\\r"; break;
        case '\t': o += "\\t"; break;
        default:
            if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); o += b; }
            else o += char(c);
        }
    }
    return o + "\"";
}

inline std::string listingJson(const std::vector<Entry>& es) {
    std::string o = "[";
    for (size_t i = 0; i < es.size(); ++i) {
        const Entry& e = es[i];
        if (i) o += ",";
        o += "{\"name\":" + jsonString(e.name) + ",\"dir\":" + (e.dir ? "true" : "false") +
             ",\"size\":" + std::to_string(e.size) + ",\"mtime\":" + std::to_string(e.mtimeMs) + "}";
    }
    return o + "]";
}

inline std::string classify(int err, const std::string& msg) {
    auto has = [&](const char* s) { return msg.find(s) != std::string::npos; };
    if (has("LOGON_FAILURE") || has("ACCOUNT_") || has("PASSWORD_") || has("WRONG_PASSWORD") || has("NETWORK_ACCESS_DENIED"))
        return "auth";
    if (has("BAD_NETWORK_NAME")) return "noshare";
    if (has("Can not resolve")) return "unreachable";
    switch (-err) {
    case ECONNREFUSED: case ETIMEDOUT: case EHOSTUNREACH: case ENETUNREACH: case ECONNRESET:
    case ECONNABORTED: case EPIPE: case ENOTCONN:
#ifdef EHOSTDOWN
    case EHOSTDOWN:
#endif
        return "unreachable";
    case ENOENT: case ENOTDIR:
        return "missing";
    case EACCES: case EPERM:
        return has("OBJECT_") || has("ACCESS_DENIED") ? "denied" : "auth";
    default:
        return "other";
    }
}

inline int statusFor(const std::string& cls) {
    if (cls == "auth" || cls == "denied") return 403;
    if (cls == "missing" || cls == "noshare") return 404;
    if (cls == "unreachable") return 502;
    return 500;
}

}

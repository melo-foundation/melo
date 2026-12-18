#include <mecab.h>
#include <winmain.h>

#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace {

std::vector<std::string> fields(const char* f) {
    std::vector<std::string> out(1);
    bool quoted = false;
    for (const char* p = f; *p; ++p) {
        if (*p == '"') quoted = !quoted;
        else if (*p == ',' && !quoted) out.emplace_back();
        else out.back() += *p;
    }
    return out;
}

}

int main(int argc, char** argv) {
    if (argc != 2) {
        std::fprintf(stderr, "usage: melo-mecab <dictionary dir>\n");
        return 2;
    }
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    const std::string dic = argv[1], rc = dic + "/dicrc";
    const char* args[] = {"melo-mecab", "-r", rc.c_str(), "-d", dic.c_str()};
    MeCab::Model* model = MeCab::createModel(5, const_cast<char**>(args));
    if (!model) {
        std::fprintf(stderr, "%s\n", MeCab::getLastError());
        return 1;
    }
    MeCab::Tagger* tagger = model->createTagger();
    MeCab::Lattice* lattice = model->createLattice();
    std::ios::sync_with_stdio(false);
    std::string line, out;
    while (std::getline(std::cin, line)) {
        out.clear();
        lattice->set_sentence(line.data(), line.size());
        if (tagger->parse(lattice)) {
            for (const MeCab::Node* n = lattice->bos_node()->next; n && n->stat != MECAB_EOS_NODE; n = n->next) {
                const std::vector<std::string> f = fields(n->feature);
                out.append(n->surface, n->length);
                out += '\t';
                out += f[0];
                out += '\t';
                if (f.size() > 1) out += f[1];
                out += '\t';
                if (f.size() > 7 && f[7] != "*") out += f[7];
                out += '\n';
            }
        }
        out += '\n';
        std::fwrite(out.data(), 1, out.size(), stdout);
        std::fflush(stdout);
    }
    delete lattice;
    delete tagger;
    delete model;
    return 0;
}

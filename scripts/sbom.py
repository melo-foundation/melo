#!/usr/bin/env python3
"""Writes a CycloneDX 1.6 SBOM of everything a melo release bundles.

  scripts/sbom.py --workflow .github/workflows/release.yml -o melo-sbom.cdx.json \
      [--qt-sbom qt-static/sbom] [--dpkg-appdir full=AppDir --dpkg-appdir lite=AppDir-lite] \
      [--ubuntu-packages full=PACKAGES.txt] [--arch-packages anylinux=arch-packages.txt] \
      [--node-modules full=AppDir/usr/share/melo/node_modules] [--windows-packages FILE] [--ref alpha-4.4]
  scripts/sbom.py --windows-list dist [--gst-root DIR] [--vcpkg-root DIR] -o FILE
      the libraries a Windows dist folder bundles, for --windows-packages

Pinned versions come from the workflow's env and the vendor scripts; distro
libraries from dpkg (at build time) or a package list (for an old release).
Standard library only: it runs on the build runner and on a dev machine alike.
"""
import argparse, datetime, glob, hashlib, json, os, re, subprocess, sys, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QT_MODULES_RE = re.compile(r'for m in ((?:qt[a-z0-9]+ ?)+); do')
QT_UNUSED = re.compile(r'(^|-)(rhi-miniengine|opengl-headers|opengl-es2|Test|TestInternalsPrivate|Bootstrap|QSQLite|QTiffPlugin|QMngPlugin|QJp2Plugin'
                       r'|QTgaPlugin|QWbmpPlugin|QICNSPlugin|QMacHeif|QMacJp2|WaylandCompositor|QWaylandIvi'
                       r'|QWaylandEglStream|QuickControls2Material|qtquickcontrols2material|DBus-Attribution)')


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


ORC_CPE = 'cpe:2.3:a:gstreamer:orc:{}:*:*:*:*:*:*:*'


def pin(text, name):
    m = re.search(r'^\s*%s\s*[:=]\s*"?([^"\s#]+)"?' % re.escape(name), text, re.M)
    return m.group(1) if m else None


def comp(kind, name, version, purl=None, cpe=None, group=None, props=None, desc=None):
    c = {'type': kind, 'bom-ref': purl or f'{name}@{version}', 'name': name, 'version': version or 'unknown'}
    if group: c['group'] = group
    if desc: c['description'] = desc
    if purl: c['purl'] = purl
    if cpe: c['cpe'] = cpe
    if props: c['properties'] = [{'name': k, 'value': v} for k, v in props.items() if v]
    return c


def patches_for(prefix, version):
    """CycloneDX pedigree for melo's patches to one upstream: patches/<prefix>-*.patch.
    A patch resolves the CVE ids it names, and those patches/cves.txt lists for it."""
    listed = {}
    cv = os.path.join(ROOT, 'patches', 'cves.txt')
    if os.path.exists(cv):
        for line in read(cv).splitlines():
            parts = line.split('#')[0].split()
            if len(parts) >= 2: listed.setdefault(parts[0], []).extend(parts[1:])
    out = []
    for p in sorted(glob.glob(os.path.join(ROOT, 'patches', f'{prefix}*.patch'))):
        if version and re.search(r'-\d+\.\d+', os.path.basename(p)) and version not in os.path.basename(p):
            continue
        text = read(p)
        name = os.path.basename(p)
        ids = sorted(set(re.findall(r'CVE-\d{4}-\d{4,}', text)) | set(listed.get(name, [])))
        e = {'type': 'backport' if ids else 'unofficial',
             'diff': {'url': f'patches/{name}#sha256={hashlib.sha256(text.encode()).hexdigest()}'}}
        if ids: e['resolves'] = [{'type': 'security', 'id': i, 'source': {'name': 'NVD', 'url': f'https://nvd.nist.gov/vuln/detail/{i}'}} for i in ids]
        out.append(e)
    return out


def spdx_packages(path):
    """Packages of a Qt SBOM: SPDX JSON, or tag:value (what Qt writes without Python)."""
    if path.endswith('.json'):
        d = json.load(open(path))
        for p in d.get('packages', []):
            yield {'SPDXID': p['SPDXID'], 'name': p.get('name'), 'version': p.get('versionInfo'),
                   'refs': [r['referenceLocator'] for r in p.get('externalRefs', [])],
                   'download': p.get('downloadLocation')}
        return
    cur = None
    for line in read(path).splitlines():
        if line.startswith('PackageName: '):
            if cur: yield cur
            cur = {'name': line[13:].strip(), 'refs': []}
        elif cur is None:
            continue
        elif line.startswith('SPDXID: '): cur['SPDXID'] = line[8:].strip()
        elif line.startswith('PackageVersion: '): cur['version'] = line[16:].strip()
        elif line.startswith('PackageDownloadLocation: '): cur['download'] = line[25:].strip()
        elif line.startswith('ExternalRef: '): cur['refs'].append(line.split()[-1])
        elif line.startswith(('FileName: ', 'SnippetSPDXID: ')):
            yield cur; cur = None
    if cur: yield cur


def qt_thirdparty(sbom_dir, modules, qt_version):
    """Third-party code Qt's own SBOM says each shipped module carries."""
    seen, out = set(), []
    for m in modules:
        f = os.path.join(sbom_dir, f'{m}-{qt_version}.spdx.json')
        if not os.path.exists(f): f = os.path.join(sbom_dir, f'{m}-{qt_version}.spdx')
        if not os.path.exists(f):
            print(f'sbom: {m} has no SBOM in {sbom_dir}', file=sys.stderr); continue
        for p in spdx_packages(f):
            sid = p.get('SPDXID', '')
            if '-3rdparty-' not in sid or 'system-3rdparty' in sid: continue
            label = sid.split('3rdparty-sources-')[-1].split('3rdparty-module-')[-1]
            if QT_UNUSED.search(label): continue
            ext = [r for r in p['refs'] if not r.startswith(('pkg:github/qt/', 'pkg:generic/TheQtCompany'))]
            purl = next((r for r in ext if r.startswith('pkg:')), None)
            cpe = next((r for r in ext if r.startswith('cpe:')), None)
            if not purl and not cpe: continue
            key = purl or cpe
            if key in seen: continue
            seen.add(key)
            name = re.sub(r'^(Bundled|Wrap)', '', p['name'].split('_Attribution_')[-1]).lower()
            if purl: name = re.split(r'[@?#]', purl.split('?')[0].split('#')[0].split('/')[-1])[0].lower() or name
            out.append(comp('library', name, p.get('version'), purl=purl, cpe=cpe,
                            props={'melo:inside': f'Qt {qt_version} {m} (static)', 'melo:in': 'all'}))
    return out


def dpkg_owner(lib):
    r = subprocess.run(['dpkg', '-S', f'*/{lib}'], capture_output=True, text=True)
    for line in r.stdout.splitlines():
        pkg = line.split(':')[0]
        if pkg: return pkg
    return None


def dpkg_info(pkg):
    r = subprocess.run(['dpkg-query', '-W', '-f=${Package}\t${Version}\t${source:Package}\t${source:Version}', pkg],
                       capture_output=True, text=True, check=True)
    return r.stdout.split('\t')


def ubuntu_codename():
    try:
        for line in read('/etc/os-release').splitlines():
            if line.startswith('VERSION_CODENAME='): return line.split('=', 1)[1]
    except OSError:
        pass
    return 'jammy'


def ubuntu_components(sources, codename, release_id):
    """sources: {(src, srcver): {'bins': set, 'libs': set, 'in': set}}"""
    out = []
    for (src, ver), v in sorted(sources.items()):
        out.append(comp('library', src, ver,
                        purl=f'pkg:deb/ubuntu/{src}@{ver}?arch=source&distro={codename}',
                        props={'melo:ecosystem': f'Ubuntu:{release_id}:LTS', 'melo:in': ','.join(sorted(v['in'])),
                               'melo:binaries': ' '.join(sorted(v['bins'])), 'melo:files': ' '.join(sorted(v['libs']))[:2000]}))
    return out


def lock_closure(lockfile, externals=(), only=None):
    """npm packages in the production closure of pnpm-lock.yaml (lockfile v9),
    less the packages the bundle leaves external (they ship as installed);
    `only`: the closure of these root packages alone."""
    text = read(lockfile)
    roots, deps, section, cur, sub, imp = [], {}, None, None, None, None
    for line in text.splitlines():
        if not line.strip(): continue
        if not line.startswith(' '):
            section = line.rstrip(':'); continue
        ind = len(line) - len(line.lstrip())
        s = line.strip()
        if section == 'importers':
            if ind == 2: imp = s.rstrip(':')
            elif ind == 4: sub = s.rstrip(':')
            elif ind == 6 and imp == '.' and sub in ('dependencies', 'optionalDependencies'): cur = s.rstrip(':').strip("'")
            elif ind == 8 and imp == '.' and sub in ('dependencies', 'optionalDependencies') and s.startswith('version:'):
                roots.append(f"{cur}@{s.split(':', 1)[1].strip()}")
        elif section == 'snapshots':
            if ind == 2:
                cur = s.rstrip(':').split(':')[0].strip("'") if not s.endswith('{}') else s[:-3].rstrip(':').strip("'")
                deps.setdefault(cur, [])
            elif ind == 4: sub = s.rstrip(':')
            elif ind == 6 and sub in ('dependencies', 'optionalDependencies'):
                n, v = s.split(':', 1)
                deps[cur].append(f"{n.strip().strip(chr(39))}@{v.strip().strip(chr(39))}")
    seen, todo = set(), [r for r in roots if r.rpartition('@')[0] not in externals
                         and (only is None or r.rpartition('@')[0] in only)]
    while todo:
        k = todo.pop()
        if k in seen: continue
        seen.add(k)
        todo.extend(deps.get(k, []))
    out = set()
    for k in seen:
        base = re.sub(r'\(.*$', '', k)
        name, _, ver = base.rpartition('@')
        out.add((name, ver))
    return sorted(out)


READINGS_ROOTS = {'pinyin-pro', 'any-ascii'}
MARKUP_ROOTS = {'htmlparser2', 'css-select', 'domhandler'}


def npm_comp(name, ver, where):
    purl_name = name.replace('@', '%40', 1) if name.startswith('@') else name
    return comp('library', name, ver, purl=f'pkg:npm/{purl_name}@{ver}', props={'melo:in': where})


def walk_node_modules(d):
    out = set()
    for root, _, files in os.walk(d):
        if 'package.json' not in files: continue
        parent = os.path.dirname(root)
        if os.path.basename(parent).startswith('@'): parent = os.path.dirname(parent)
        if os.path.basename(parent) != 'node_modules': continue
        try:
            p = json.load(open(os.path.join(root, 'package.json')))
        except (OSError, ValueError):
            continue
        if p.get('name') and p.get('version'): out.add((p['name'], p['version']))
    return out


WIN_MODULES = [
    (r'^lib(avcodec|avformat|avfilter|avutil|swresample|swscale|avdevice)$', 'ffmpeg', 'ffmpeg:ffmpeg'),
    (r'^gstreamer-', 'gstreamer', 'gstreamer_project:gstreamer'),
    (r'^(glib|gio|gobject|gmodule|gthread|girepository)-2\.0$', 'glib', 'gnome:glib'),
    (r'^libpcre2-', 'pcre2', 'pcre:pcre2'),
    (r'^libsoup-', 'libsoup', 'gnome:libsoup'),
    (r'^(openssl|libssl|libcrypto)$', 'openssl', 'openssl:openssl'),
    (r'^libxml-2\.0$', 'libxml2', 'xmlsoft:libxml2'),
    (r'^libcurl$', 'curl', 'haxx:libcurl'),
    (r'^libnghttp2$', 'nghttp2', 'nghttp2:nghttp2'),
    (r'^libpng', 'libpng', 'libpng:libpng'),
    (r'^(libjpeg|libturbojpeg)$', 'libjpeg-turbo', 'libjpeg-turbo:libjpeg-turbo'),
    (r'^libtiff-', 'libtiff', 'libtiff:libtiff'),
    (r'^libopenjp2$', 'openjpeg', 'uclouvain:openjpeg'),
    (r'^zlib$', 'zlib', 'zlib:zlib'),
    (r'^bzip2$', 'bzip2', 'bzip:bzip2'),
    (r'^libffi$', 'libffi', 'libffi_project:libffi'),
    (r'^expat$', 'expat', 'libexpat_project:libexpat'),
    (r'^freetype2$', 'freetype', 'freetype:freetype'),
    (r'^fontconfig$', 'fontconfig', 'fontconfig_project:fontconfig'),
    (r'^harfbuzz', 'harfbuzz', 'harfbuzz_project:harfbuzz'),
    (r'^fribidi$', 'fribidi', 'gnu:fribidi'),
    (r'^(cairo|cairo-.*)$', 'cairo', 'cairographics:cairo'),
    (r'^pixman-1$', 'pixman', 'pixman:pixman'),
    (r'^(pango|pango.*)$', 'pango', 'gnome:pango'),
    (r'^librsvg-', 'librsvg', 'gnome:librsvg'),
    (r'^gdk-pixbuf-', 'gdk-pixbuf', 'gnome:gdk-pixbuf'),
    (r'^gtk4', 'gtk', 'gtk:gtk'),
    (r'^libass$', 'libass', 'libass_project:libass'),
    (r'^sqlite3$', 'sqlite', 'sqlite:sqlite'),
    (r'^libpsl$', 'libpsl', 'rockdaboot:libpsl'),
    (r'^libproxy-', 'libproxy', 'libproxy_project:libproxy'),
    (r'^libsrtp2$', 'libsrtp', 'cisco:libsrtp'),
    (r'^srt$', 'srt', 'srtalliance:srt'),
    (r'^nice$', 'libnice', None),
    (r'^openh264$', 'openh264', 'cisco:openh264'),
    (r'^(x264)$', 'x264', 'videolan:x264'),
    (r'^x265$', 'x265', 'multicorewareinc:x265'),
    (r'^dav1d$', 'dav1d', 'videolan:dav1d'),
    (r'^vpx$', 'libvpx', 'webmproject:libvpx'),
    (r'^libmpg123$', 'mpg123', 'mpg123:mpg123'),
    (r'^opus$', 'opus', 'opus-codec:opus'),
    (r'^(vorbis|vorbisenc|vorbisfile)$', 'libvorbis', 'xiph:libvorbis'),
    (r'^ogg$', 'libogg', 'xiph.org:libogg'),
    (r'^flac$', 'flac', 'flac_project:flac'),
    (r'^speex$', 'speex', 'xiph:speex'),
    (r'^(theora|theoradec|theoraenc)$', 'libtheora', 'xiph:theora'),
    (r'^wavpack$', 'wavpack', 'wavpack:wavpack'),
    (r'^taglib$', 'taglib', 'taglib:taglib'),
    (r'^libdvdread$', 'libdvdread', 'videolan:libdvdread'),
    (r'^libdvdnav$', 'libdvdnav', 'videolan:libdvdnav'),
    (r'^librtmp$', 'rtmpdump', 'rtmpdump_project:rtmpdump'),
    (r'^libiconv$', 'libiconv', 'gnu:libiconv'),
    (r'^json-glib-', 'json-glib', None),
    (r'^orc-', 'orc', 'gstreamer:orc'),
]


FFMPEG_RELEASES = {(59, 18): '5.0', (59, 37): '5.1', (60, 3): '6.0', (60, 31): '6.1', (61, 3): '7.0',
                   (61, 19): '7.1', (62, 11): '8.0', (62, 28): '8.1', (63, 1): '9.0', (63, 24): '9.1'}
WIN_STATIC = [('gstvpx.dll', 'vpx', rb'libvpx-v?([0-9]+(?:\.[0-9]+)+)')]


def ffmpeg_release(gst_root):
    """The FFmpeg release of the bundle's libavcodec; a point release only when
    ffversion.h names one on the same branch."""
    pc = os.path.join(gst_root, 'lib', 'pkgconfig', 'libavcodec.pc')
    m = os.path.exists(pc) and re.search(r'^Version:\s*([0-9]+)\.([0-9]+)', read(pc), re.M)
    if not m: sys.exit(f'sbom: FFmpeg DLLs are bundled but {pc} has no Version')
    branch = FFMPEG_RELEASES.get((int(m.group(1)), int(m.group(2))))
    if not branch: sys.exit(f'sbom: libavcodec {m.group(1)}.{m.group(2)} is in no FFmpeg release FFMPEG_RELEASES lists')
    ffh = os.path.join(gst_root, 'include', 'libavutil', 'ffversion.h')
    v = os.path.exists(ffh) and re.search(r'FFMPEG_VERSION\s+"n?([0-9][0-9.]*)"', read(ffh))
    return v.group(1) if v and (v.group(1) + '.').startswith(branch + '.') else branch


def windows_list(dist, gst_root, vcpkg_root):
    """"name version source files" lines: what dist carries from GStreamer's
    Windows bundle (versions from its pkg-config files) and from vcpkg."""
    dlls, paths = {}, {}
    for root, _, files in os.walk(dist):
        for f in files:
            if f.lower().endswith('.dll'):
                dlls[f.lower()] = f
                paths[f.lower()] = os.path.join(root, f)
    rows = {}

    def add(name, ver, src, files):
        rows.setdefault((name, ver, src), set()).update(files)

    def module(mod, ver):
        return next((n for pat, n, _ in WIN_MODULES if re.search(pat, mod)), mod), ver
    owned = set()
    info = os.path.join(vcpkg_root, 'installed', 'vcpkg', 'info') if vcpkg_root else ''
    for lst in sorted(glob.glob(os.path.join(info, '*_x64-windows.list'))):
        port, ver = os.path.basename(lst).split('_')[:2]
        files = [os.path.basename(l).lower() for l in read(lst).split() if re.match(r'x64-windows/bin/[^/]+\.dll$', l)]
        files = [f for f in files if f in dlls]
        owned.update(files)
        if files: add(port, ver, 'vcpkg', [dlls[f] for f in files])
    for pc in sorted(glob.glob(os.path.join(gst_root, 'lib', 'pkgconfig', '*.pc'))):
        text = read(pc)
        ver = re.search(r'^Version:\s*(\S+)', text, re.M)
        libs = re.search(r'^Libs:(.*)$', text, re.M)
        if not ver or not libs: continue
        stems = [l.lower() for l in re.findall(r'(?:^|\s)-l(\S+)', libs.group(1))]
        files = sorted({f for d, f in dlls.items() for s in stems if d not in owned
                        and re.fullmatch(rf'(lib)?{re.escape(s)}(-[0-9.]+)*(-x64)?\.dll', d)})
        if not files: continue
        name, v = module(os.path.basename(pc)[:-3], ver.group(1))
        if name == 'ffmpeg': v = ffmpeg_release(gst_root)
        add(name, v, 'gstreamer', files)
    for plugin, mod, pat in WIN_STATIC:
        if plugin not in dlls: continue
        pc = os.path.join(gst_root, 'lib', 'pkgconfig', mod + '.pc')
        m = os.path.exists(pc) and re.search(r'^Version:\s*(\S+)', read(pc), re.M)
        if not m:
            with open(paths[plugin], 'rb') as f:
                m = re.search(pat, f.read())
        ver = m.group(1) if m else 'unknown'
        if isinstance(ver, bytes): ver = ver.decode()
        if not m: print(f'sbom: no {mod} version in {plugin}', file=sys.stderr)
        add(*module(mod, ver), 'gstreamer', [dlls[plugin]])
    return [f"{n} {v.replace(' ', '_')} {s} {','.join(sorted(fs))}" for (n, v, s), fs in sorted(rows.items())]


def windows_components(path):
    cpes = {n: c for _, n, c in WIN_MODULES}
    lines = [l.split() for l in read(path).splitlines() if len(l.split()) >= 3]
    gst_version = next((p[1] for p in lines if p[0] == 'gstreamer'), '')
    ranks = os.path.join(ROOT, 'src', 'audio', 'LibavRanks.h')
    kept = re.search(r'keep\[\]\s*=\s*\{([^}]*)\}', read(ranks)) if os.path.exists(ranks) else None
    keep = re.findall(r'"avdec_(\w+)"', kept.group(1)) if kept else []
    out = []
    for parts in lines:
        name, ver, src = parts[:3]
        cpe = cpes.get(name)
        inside = f'GStreamer {gst_version} for Windows' if src == 'gstreamer' else src
        props = {'melo:in': 'windows', 'melo:inside': inside,
                 'melo:files': parts[3].replace(',', ' ') if len(parts) > 3 else None}
        if name == 'ffmpeg' and keep:
            props['melo:ffmpeg-enabled'] = 'decoder=' + ','.join(keep)
        out.append(comp('library', name, ver, purl=f'pkg:generic/{name}@{ver}',
                        cpe=f'cpe:2.3:a:{cpe}:{ver}:*:*:*:*:*:*:*' if cpe and re.match(r'^[0-9]', ver) else None,
                        props=props))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-o', '--out', required=True)
    ap.add_argument('--workflow', help="release.yml: its env pins Qt, ICU, Node, dav1d")
    ap.add_argument('--windows-list', metavar='DIST',
                    help="write the libraries a Windows dist folder bundles to --out, for --windows-packages")
    ap.add_argument('--gst-root', default=os.environ.get('GSTREAMER_1_0_ROOT_MSVC_X86_64'))
    ap.add_argument('--vcpkg-root', default=os.environ.get('VCPKG_INSTALLATION_ROOT'))
    ap.add_argument('--windows-packages', metavar='FILE', help='what --windows-list wrote')
    ap.add_argument('--qt-sbom', help="Qt's sbom/ directory (configure -sbom)")
    ap.add_argument('--dpkg-appdir', action='append', default=[], metavar='ARTIFACT=DIR')
    ap.add_argument('--ubuntu-packages', action='append', default=[], metavar='ARTIFACT=FILE',
                    help='src=version lines, as release-sources.sh writes them')
    ap.add_argument('--ubuntu-release', default='22.04')
    ap.add_argument('--arch-packages', action='append', default=[], metavar='ARTIFACT=FILE',
                    help='"name version licence" lines, as anylinux-appimage.sh writes them')
    ap.add_argument('--node-modules', action='append', default=[], metavar='ARTIFACT=DIR')
    ap.add_argument('--lockfile', help='default: <tree>/sidecar/pnpm-lock.yaml')
    ap.add_argument('--ref', default=os.environ.get('GITHUB_REF_NAME', ''))
    ap.add_argument('--tree', help='the source tree the release was built from (default: this one)')
    a = ap.parse_args()
    global ROOT
    if a.tree: ROOT = os.path.abspath(a.tree)
    if a.windows_list:
        if not a.gst_root: sys.exit('sbom: --windows-list needs --gst-root')
        lines = windows_list(a.windows_list, a.gst_root, a.vcpkg_root)
        with open(a.out, 'w') as f:
            f.write(''.join(l + '\n' for l in lines))
        print(f'sbom: {a.out}: {len(lines)} Windows libraries')
        return
    if not a.workflow: sys.exit('sbom: --workflow is required')

    wf = read(a.workflow)
    qt = pin(wf, 'QT_VERSION'); icu = pin(wf, 'ICU_VERSION'); node = pin(wf, 'NODE_VERSION')
    dav1d = pin(wf, 'DAV1D_VERSION'); gstrs = pin(wf, 'GST_RS_VERSION')
    m = QT_MODULES_RE.search(wf)
    qt_modules = m.group(1).split() if m else []
    if not (qt and qt_modules): sys.exit('sbom: no QT_VERSION or Qt module list in ' + a.workflow)
    rt = re.search(r'type2-runtime/releases/download/(\d+)/', wf)
    vendor = read(os.path.join(ROOT, 'scripts', 'setup-vendor.sh'))
    ffm = read(os.path.join(ROOT, 'scripts', 'build-ffmpeg.sh'))
    anyl = read(os.path.join(ROOT, 'scripts', 'anylinux-appimage.sh'))
    gstb = read(os.path.join(ROOT, 'scripts', 'build-gstreamer-linux.sh'))
    gst_built = [s.split('=', 1)[0] for s in a.dpkg_appdir
                 if os.path.exists(os.path.join(s.split('=', 1)[1], 'usr', 'share', 'melo', 'gstreamer-COPYING'))]
    cmake = read(os.path.join(ROOT, 'CMakeLists.txt'))
    melo_ver = re.search(r'^project\(melo VERSION ([0-9.]+)', cmake, re.M).group(1)

    comps = []
    for mod in qt_modules:
        c = comp('framework', mod, qt, group='qt', purl=f'pkg:generic/qt/{mod}@{qt}',
                 cpe=f'cpe:2.3:a:qt:qt:{qt}:*:*:*:*:*:*:*',
                 props={'melo:in': 'all', 'melo:build': 'static, from source'})
        p = patches_for(mod + '-', qt)
        if p: c['pedigree'] = {'patches': p}
        comps.append(c)
    if a.qt_sbom and os.path.isdir(a.qt_sbom):
        comps += qt_thirdparty(a.qt_sbom, qt_modules, qt)
    else:
        print("sbom: no Qt SBOM directory; Qt's bundled libraries (libwebp, libpng, harfbuzz...) are left out",
              file=sys.stderr)
    if icu:
        comps.append(comp('library', 'icu', icu, purl=f'pkg:github/unicode-org/icu@release-{icu.replace(".", "-")}',
                          cpe=f'cpe:2.3:a:unicode:international_components_for_unicode:{icu}:*:*:*:*:*:*:*',
                          props={'melo:in': 'linux', 'melo:build': 'static, from source'}))
    if node:
        comps.append(comp('application', 'node', node, purl=f'pkg:generic/nodejs/node@{node}',
                          cpe=f'cpe:2.3:a:nodejs:node.js:{node}:*:*:*:*:*:*:*',
                          props={'melo:in': 'full,anylinux,deb,rpm,windows', 'melo:build': 'nodejs.org binary'}))
    fv = pin(ffm, 'VER')
    if fv:
        enabled = ';'.join(f'{k}={v}' for k, v in re.findall(r'--enable-(protocol|demuxer|decoder|parser|encoder|muxer|filter)=(\S+)', ffm))
        comps.append(comp('application', 'ffmpeg', fv, purl=f'pkg:generic/ffmpeg@{fv}',
                          cpe=f'cpe:2.3:a:ffmpeg:ffmpeg:{fv}:*:*:*:*:*:*:*',
                          props={'melo:in': 'all', 'melo:ffmpeg-enabled': enabled}))
    pm = pin(vendor, 'PM_VER')
    if pm:
        c = comp('library', 'projectm', pm.lstrip('v'), purl=f'pkg:github/projectM-visualizer/projectm@{pm}',
                 props={'melo:in': 'all', 'melo:build': 'static, from source'})
        p = patches_for('projectm-', None)
        if p: c['pedigree'] = {'patches': p}
        comps.append(c)
    if dav1d:
        comps.append(comp('library', 'dav1d', dav1d, purl=f'pkg:generic/videolan/dav1d@{dav1d}',
                          cpe=f'cpe:2.3:a:videolan:dav1d:{dav1d}:*:*:*:*:*:*:*', props={'melo:in': 'full,anylinux'}))
    if gstrs:
        comps.append(comp('library', 'gst-plugin-dav1d', gstrs, purl=f'pkg:gitlab/gstreamer/gst-plugins-rs@{gstrs}',
                          props={'melo:in': 'full,anylinux'}))
    if rt:
        comps.append(comp('application', 'appimage-type2-runtime', rt.group(1),
                          purl=f'pkg:github/AppImage/type2-runtime@{rt.group(1)}', props={'melo:in': 'full,lite'}))
        rs = read(os.path.join(ROOT, 'scripts', 'release-sources.sh'))
        for name, cpe_v in (('fuse', 'cpe:2.3:a:libfuse_project:libfuse:{}:*:*:*:*:*:*:*'), ('squashfuse', None)):
            mm = re.search(rf'/{name}-(\d+\.\d+\.\d+)\.tar', rs)
            if mm:
                v = mm.group(1)
                comps.append(comp('library', 'libfuse' if name == 'fuse' else name, v,
                                  purl=f'pkg:generic/{name}@{v}', cpe=cpe_v.format(v) if cpe_v else None,
                                  props={'melo:in': 'full,lite', 'melo:inside': 'AppImage runtime'}))
    for key, name in (('URUNTIME_VERSION', 'uruntime'), ('SHARUN_VERSION', 'sharun')):
        v = pin(anyl, key)
        if v: comps.append(comp('application', name, v.lstrip('v'), purl=f'pkg:generic/{name}@{v.lstrip("v")}',
                                props={'melo:in': 'anylinux'}))
    gv, orc = pin(gstb, 'GST_VERSION'), pin(gstb, 'ORC_VERSION')
    if gst_built and gv:
        comps.append(comp('library', 'gstreamer', gv, purl=f'pkg:generic/gstreamer/gstreamer@{gv}',
                          cpe=f'cpe:2.3:a:gstreamer_project:gstreamer:{gv}:*:*:*:*:*:*:*',
                          props={'melo:in': ','.join(gst_built),
                                 'melo:build': 'core, base, good and bad from source (scripts/build-gstreamer-linux.sh)'}))
    if gst_built and orc:
        comps.append(comp('library', 'orc', orc, purl=f'pkg:generic/gstreamer/orc@{orc}', cpe=ORC_CPE.format(orc),
                          props={'melo:in': ','.join(gst_built), 'melo:build': 'from source'}))
    libav = {}
    glv = pin(anyl, 'GST_LIBAV_VERSION')
    if glv: libav.setdefault(glv, []).append('anylinux')
    if gst_built and gv: libav.setdefault(gv, []).extend(gst_built)
    for v, where in sorted(libav.items()):
        comps.append(comp('library', 'gst-libav', v, purl=f'pkg:generic/gstreamer/gst-libav@{v}',
                          props={'melo:in': ','.join(where), 'melo:build': "from source, on melo's FFmpeg"}))
    comps.append(comp('application', 'yt-dlp', 'latest',
                      desc='Downloaded on first run and kept up to date by melo; not in the release files',
                      props={'melo:in': 'runtime-download'}))

    sources, codename = {}, ubuntu_codename()
    for spec in a.dpkg_appdir:
        art, d = spec.split('=', 1)
        libs = set()
        for root, _, files in os.walk(os.path.join(d, 'usr', 'lib')):
            libs |= {f for f in files if '.so' in f}
        for f in ('usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner',):
            if os.path.exists(os.path.join(d, f)): libs.add(os.path.basename(f))
        for lib in sorted(libs):
            if art in gst_built and re.match(r'^(libgst[\w-]*-1\.0\.so|liborc-0\.4\.so|libgst\w+\.so$|gst-plugin-scanner$)', lib) \
                    and lib != 'libgstdav1d.so':
                continue
            owner = dpkg_owner(lib)
            if not owner:
                print(f'sbom: {art}: no Ubuntu package owns {lib}', file=sys.stderr); continue
            b, bv, s, sv = dpkg_info(owner)
            e = sources.setdefault((s or b, sv or bv), {'bins': set(), 'libs': set(), 'in': set()})
            e['bins'].add(f'{b}={bv}'); e['libs'].add(lib); e['in'].add(art)
    for spec in a.ubuntu_packages:
        art, f = spec.split('=', 1)
        for line in read(f).split():
            s, v = line.split('=', 1)
            sources.setdefault((s, v), {'bins': set(), 'libs': set(), 'in': set()})['in'].add(art)
    comps += ubuntu_components(sources, codename, a.ubuntu_release)
    if a.windows_packages:
        comps += windows_components(a.windows_packages)
    for spec in a.arch_packages:
        art, f = spec.split('=', 1)
        for line in read(f).splitlines():
            parts = line.split(None, 2)
            if len(parts) < 2: continue
            comps.append(comp('library', parts[0], parts[1], purl=f'pkg:alpm/arch/{parts[0]}@{parts[1]}?arch=x86_64',
                              props={'melo:ecosystem': 'Arch Linux', 'melo:in': art,
                                     'melo:license': parts[2] if len(parts) > 2 else None}))

    npm = {}
    a.lockfile = a.lockfile or os.path.join(ROOT, 'sidecar', 'pnpm-lock.yaml')
    if os.path.exists(a.lockfile):
        pkg = json.load(open(os.path.join(os.path.dirname(a.lockfile), 'package.json')))
        externals = set(re.findall(r'--external:(\S+)', pkg.get('scripts', {}).get('build', '')))
        readings = lock_closure(a.lockfile, only=READINGS_ROOTS)
        markup = lock_closure(a.lockfile, only=MARKUP_ROOTS)
        main = lock_closure(a.lockfile, externals | READINGS_ROOTS | MARKUP_ROOTS)
        for n, v in main:
            npm.setdefault((n, v), set()).add('sidecar bundle')
        for n, v in readings:
            npm.setdefault((n, v), set()).add('readings bundle')
        for n, v in markup:
            npm.setdefault((n, v), set()).add('plugin markup bundle')
    mecab = read(os.path.join(ROOT, 'cmake', 'MeCab.cmake'))
    mv = re.search(r'set\(MELO_MECAB_VER (\S+)\)', mecab)
    iv = re.search(r'set\(MELO_IPADIC_VER (\S+)\)', mecab)
    if mv:
        c = comp('application', 'mecab', mv.group(1), purl=f'pkg:generic/mecab@{mv.group(1)}',
                 props={'melo:in': 'melo-mecab', 'melo:license': 'BSD-3-Clause, LICENSES/mecab-BSD.txt'})
        p = patches_for('mecab-', mv.group(1))
        if p: c['pedigree'] = {'patches': p}
        comps.append(c)
    if iv:
        comps.append(comp('data', 'mecab-ipadic', iv.group(1),
                          props={'melo:in': 'readings dictionary, compiled by melo-mecab-dict-index',
                                 'melo:license': 'NAIST and ICOT notice, LICENSES/mecab-ipadic.txt'}))
    smb2 = re.search(r'set\(MELO_SMB2_VER (\S+)\)', read(os.path.join(ROOT, 'cmake', 'Smb2.cmake')))
    if smb2:
        comps.append(comp('library', 'libsmb2', smb2.group(1), purl=f'pkg:github/sahlberg/libsmb2@libsmb2-{smb2.group(1)}',
                          props={'melo:in': 'melo-smb (Linux)',
                                 'melo:license': 'LGPL-2.1-or-later, LICENSES/libsmb2-COPYING.txt, LICENSES/LGPL-2.1.txt'}))
    for spec in a.node_modules:
        art, d = spec.split('=', 1)
        for n, v in walk_node_modules(d):
            npm.setdefault((n, v), set()).add(f'{art} node_modules')
    comps += [npm_comp(n, v, ', '.join(sorted(w))) for (n, v), w in sorted(npm.items())]

    bom = {
        '$schema': 'http://cyclonedx.org/schema/bom-1.6.schema.json',
        'bomFormat': 'CycloneDX', 'specVersion': '1.6', 'version': 1,
        'serialNumber': f'urn:uuid:{uuid.uuid4()}',
        'metadata': {
            'timestamp': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'tools': {'components': [{'type': 'application', 'name': 'melo scripts/sbom.py'}]},
            'component': comp('application', 'melo', melo_ver, purl=f'pkg:github/melo-foundation/melo@{a.ref or melo_ver}',
                              props={'melo:ref': a.ref, 'melo:ubuntu': f'{a.ubuntu_release} ({codename})'}),
        },
        'components': comps,
    }
    with open(a.out, 'w') as f:
        json.dump(bom, f, indent=1)
    kinds = {}
    for c in comps:
        k = (c.get('purl') or 'other').split('/')[0].split(':')[-1]
        kinds[k] = kinds.get(k, 0) + 1
    print(f'sbom: {a.out}: {len(comps)} components ' + ', '.join(f'{k} {n}' for k, n in sorted(kinds.items())))


if __name__ == '__main__':
    main()

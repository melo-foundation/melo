#!/usr/bin/env python3
"""Writes a CycloneDX 1.6 SBOM of everything a melo Linux release bundles.

  scripts/sbom.py --workflow .github/workflows/release.yml -o melo-sbom.cdx.json \
      [--qt-sbom qt-static/sbom] [--dpkg-appdir full=AppDir --dpkg-appdir lite=AppDir-lite] \
      [--ubuntu-packages full=PACKAGES.txt] [--arch-packages anylinux=arch-packages.txt] \
      [--node-modules full=AppDir/usr/share/melo/node_modules] [--ref alpha-4.4]

Pinned versions come from the workflow's env and the vendor scripts; distro
libraries from dpkg (at build time) or a package list (for an old release).
Standard library only: it runs on the build runner and on a dev machine alike.
"""
import argparse, datetime, glob, hashlib, json, os, re, subprocess, sys, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# the Qt modules release.yml builds; a module it stops building leaves the SBOM
QT_MODULES_RE = re.compile(r'for m in ((?:qt[a-z0-9]+ ?)+); do')
# Qt third-party code melo's static build never links: tests, host tools,
# drivers and plugins it does not import (CMakeLists.txt qt_import_plugins)
QT_UNUSED = re.compile(r'(^|-)(rhi-miniengine|opengl-headers|opengl-es2|Test|TestInternalsPrivate|Bootstrap|QSQLite|QTiffPlugin|QMngPlugin|QJp2Plugin'
                       r'|QTgaPlugin|QWbmpPlugin|QICNSPlugin|QMacHeif|QMacJp2|WaylandCompositor|QWaylandIvi'
                       r'|QWaylandEglStream|QuickControls2Material|qtquickcontrols2material|DBus-Attribution)')


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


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
            continue   # a patch for another version of this upstream
        text = read(p)
        name = os.path.basename(p)
        ids = sorted(set(re.findall(r'CVE-\d{4}-\d{4,}', text)) | set(listed.get(name, [])))
        # the file is in the tagged tree; the hash pins which version of it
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
            if not purl and not cpe: continue   # protocol XML and snippets: nothing to look up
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


def lock_closure(lockfile, externals=()):
    """npm packages in the production closure of pnpm-lock.yaml (lockfile v9),
    less the packages the bundle leaves external (they ship as installed)."""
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
    seen, todo = set(), [r for r in roots if r.rpartition('@')[0] not in externals]
    while todo:
        k = todo.pop()
        if k in seen: continue
        seen.add(k)
        todo.extend(deps.get(k, []))
    out = set()
    for k in seen:
        base = re.sub(r'\(.*$', '', k)   # peer suffixes: name@1.0.0(peer@2)
        name, _, ver = base.rpartition('@')
        out.add((name, ver))
    return sorted(out)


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-o', '--out', required=True)
    ap.add_argument('--workflow', required=True, help="release.yml: its env pins Qt, ICU, Node, dav1d")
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
                          props={'melo:in': 'all', 'melo:build': 'static, from source'}))
    if node:
        comps.append(comp('application', 'node', node, purl=f'pkg:generic/nodejs/node@{node}',
                          cpe=f'cpe:2.3:a:nodejs:node.js:{node}:*:*:*:*:*:*:*',
                          props={'melo:in': 'full,anylinux,deb,rpm', 'melo:build': 'nodejs.org binary'}))
    fv = pin(ffm, 'VER')
    if fv:
        # what the configure line enables; the scan reads it to judge reach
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
        # release-sources.sh pins what the runtime links statically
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
    comps.append(comp('application', 'yt-dlp', 'latest',
                      desc='Downloaded on first run and kept up to date by melo; not in the release files',
                      props={'melo:in': 'runtime-download'}))

    # distro libraries
    sources, codename = {}, ubuntu_codename()
    for spec in a.dpkg_appdir:
        art, d = spec.split('=', 1)
        libs = set()
        for root, _, files in os.walk(os.path.join(d, 'usr', 'lib')):
            libs |= {f for f in files if '.so' in f}
        for f in ('usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner',):
            if os.path.exists(os.path.join(d, f)): libs.add(os.path.basename(f))
        for lib in sorted(libs):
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
    for spec in a.arch_packages:
        art, f = spec.split('=', 1)
        for line in read(f).splitlines():
            parts = line.split(None, 2)
            if len(parts) < 2: continue
            comps.append(comp('library', parts[0], parts[1], purl=f'pkg:alpm/arch/{parts[0]}@{parts[1]}?arch=x86_64',
                              props={'melo:ecosystem': 'Arch Linux', 'melo:in': art,
                                     'melo:license': parts[2] if len(parts) > 2 else None}))

    # npm: the sidecar bundle (esbuild inlines the production closure) and the jsdom tree beside it
    npm = {}
    a.lockfile = a.lockfile or os.path.join(ROOT, 'sidecar', 'pnpm-lock.yaml')
    if os.path.exists(a.lockfile):
        pkg = json.load(open(os.path.join(os.path.dirname(a.lockfile), 'package.json')))
        externals = set(re.findall(r'--external:(\S+)', pkg.get('scripts', {}).get('build', '')))
        for n, v in lock_closure(a.lockfile, externals):
            npm.setdefault((n, v), set()).add('sidecar bundle')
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

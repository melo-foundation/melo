#!/usr/bin/env bash
# Fail when a tracked file turns TLS certificate checks off.
#
#   scripts/check-insecure-tls.sh
#
# A file that must name one of the patterns goes in ALLOW, as a git pathspec glob.
set -euo pipefail
cd "$(dirname "$0")/.."

ALLOW=(
  scripts/check-insecure-tls.sh
  'docs/research/*'
)

PATTERNS=(
  'rejectUnauthorized[[:space:]]*:[[:space:]]*false'
  'NODE_TLS_REJECT_UNAUTHORIZED'
  'checkServerIdentity[[:space:]]*:[[:space:]]*\(\)'
  'ignoreSslErrors'
  'VerifyNone'
  'no-check-certificate'
  'verify[[:space:]]*=[[:space:]]*False'
  'CERT_NONE'
  '_create_unverified_context'
  'SkipCertificateCheck'
  'GIT_SSL_NO_VERIFY'
  'sslVerify[[:space:]]*=?[[:space:]]*false'
  'strict-ssl[[:space:]]*=?[[:space:]]*false'
  'ssl-strict"?[[:space:]]*[,=][[:space:]]*(false|FALSE|0)'
  '(^|[^[:alnum:]_-])curl([[:space:]][^|;&#]*)?[[:space:]]-[A-Za-z]*k[A-Za-z]*([[:space:]]|$)'
  '--insecure([^-[:alnum:]]|$)'
)
RE="$(IFS='|'; echo "${PATTERNS[*]}")"

# the patterns against lines they must and must not catch
BAD=(
  'const agent = new Agent({ rejectUnauthorized: false });'
  'NODE_TLS_REJECT_UNAUTHORIZED=0 node x.js'
  'tls.connect({ checkServerIdentity: () => undefined })'
  'reply->ignoreSslErrors();'
  'conf.setPeerVerifyMode(QSslSocket::VerifyNone);'
  'yt-dlp --no-check-certificates URL'
  'requests.get(url, verify=False)'
  'ctx.verify_mode = ssl.CERT_NONE'
  'ssl._create_default_https_context = ssl._create_unverified_context'
  'Invoke-WebRequest -SkipCertificateCheck $u'
  'GIT_SSL_NO_VERIFY=1 git clone x'
  'git -c http.sslVerify=false clone x'
  'npm config set strict-ssl false'
  'g_object_set(src, "ssl-strict", FALSE, NULL);'
  'souphttpsrc ssl-strict=false location=x'
  'curl -k https://x'
  '  curl -fsSLk -o a https://x'
  'curl --insecure https://x'
  'wget --no-check-certificate https://x'
)
GOOD=(
  'curl -fsSLo linuxdeploy https://github.com/x'
  'curl -fsSL --retry 5 --retry-all-errors -o $m.tar.xz "$BASE/x"'
  'const ok = rejectUnauthorized !== false;'
  'curl -fsSL https://x | tar xz -k'
  'mkdir -p pkgroot; curl -fsSL https://x'
  'verify = True'
)
for l in "${BAD[@]}"; do
  grep -qE -- "$RE" <<< "$l" || { echo "FATAL: the check misses: $l" >&2; exit 1; }
done
for l in "${GOOD[@]}"; do
  if grep -qE -- "$RE" <<< "$l"; then echo "FATAL: the check flags: $l" >&2; exit 1; fi
done

excl=()
for a in "${ALLOW[@]}"; do excl+=(":(exclude,glob)$a"); done
if git grep -nIE -e "$RE" -- . "${excl[@]}"; then
  echo "FATAL: the lines above turn TLS certificate checks off" >&2
  exit 1
fi
echo "no TLS check turned off"

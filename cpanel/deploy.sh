#!/bin/bash
# Installs the prebuilt application on cPanel (called by .cpanel.yml).
#   cpanel/build/public  → $DEPLOYPATH   (document root, default $HOME/enp.mn)
#   cpanel/build/private → $PRIVATEPATH  (default $HOME/enp-private, not web-accessible)
# Never reads, copies, changes or deletes a .env file, .well-known, the database
# or other files in the document root (files of older releases are left there).
# Everything is checked before the first change.
set -euo pipefail
umask 022

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
: "${HOME:?HOME is not set}"
PUBLIC="${DEPLOYPATH:-$HOME/enp.mn}"; PUBLIC="${PUBLIC%/}"
PRIVATE="${PRIVATEPATH:-$HOME/enp-private}"; PRIVATE="${PRIVATE%/}"
SRC="$REPO/cpanel/build"

say()  { echo "[deploy] $*"; }
fail() { echo "[deploy] АЛДАА: $*" >&2; exit 1; }

# ---------------------------------------------------------------- 1. checks
for f in public/index.html public/.htaccess public/api/index.php private/backend/bootstrap.php \
         private/backend/vendor/autoload.php private/backend/cron/jobs.php files.txt; do
  [ -f "$SRC/$f" ] || fail "cpanel/build/$f алга. Локал дээр 'npm run package:cpanel' ажиллуулж commit хийнэ үү."
done
[ -d "$HOME" ] || fail "HOME хавтас олдсонгүй"
case "$PUBLIC/"  in "$HOME/"?*) ;; *) fail "DEPLOYPATH нь home хавтас дотор байх ёстой: $PUBLIC" ;; esac
case "$PRIVATE/" in "$HOME/"?*) ;; *) fail "PRIVATEPATH нь home хавтас дотор байх ёстой: $PRIVATE" ;; esac
case "$PUBLIC$PRIVATE" in *..*) fail "замд '..' байж болохгүй" ;; esac
case "$PUBLIC/"  in "$REPO/"*) fail "Document Root нь Git repository дотор байж болохгүй" ;; esac
case "$REPO/"    in "$PUBLIC/"*) fail "Git repository нь Document Root дотор байж болохгүй" ;; esac
case "$PRIVATE/" in "$PUBLIC/"*) fail "Хувийн хавтас нь Document Root дотор байж болохгүй" ;; esac
case "$PUBLIC/"  in "$PRIVATE/"*) fail "Document Root нь хувийн хавтас дотор байж болохгүй" ;; esac
if find "$SRC" \( -name '.env' -o -name '.git' \) | grep -q .; then fail "cpanel/build дотор .env/.git байна"; fi

# ---------------------------------------------------------------- 2. private backend
mkdir -p "$PRIVATE" "$PUBLIC"
chmod 700 "$PRIVATE"
rm -rf "${PRIVATE:?}/backend.new"
cp -R "$SRC/private/backend" "$PRIVATE/backend.new"
if [ -d "$PRIVATE/backend/storage" ]; then # logs, cache and rate limits survive
  cp -Rp "$PRIVATE/backend/storage/." "$PRIVATE/backend.new/storage/"
fi
cp "$SRC/private/.htaccess" "$PRIVATE/.htaccess"
printf '%s\n' "$REPO/.env" > "$PRIVATE/env-path.new"
mv -f "$PRIVATE/env-path.new" "$PRIVATE/env-path"

if [ -d "$PRIVATE/backend" ]; then
  rm -rf "${PRIVATE:?}/backend.prev"
  mv "$PRIVATE/backend" "$PRIVATE/backend.prev"
fi
mv "$PRIVATE/backend.new" "$PRIVATE/backend"
say "хувийн backend → $PRIVATE/backend (өмнөх нь backend.prev)"

# ---------------------------------------------------------------- 3. .htaccess
# cPanel writes its PHP handler / php.ini blocks into this file: keep them.
# Old Passenger (Node.js) blocks are dropped; the previous file is backed up.
HT="$PUBLIC/.htaccess"
cp "$SRC/public/.htaccess" "$PRIVATE/htaccess.new"
if [ -f "$HT" ]; then
  cp "$HT" "$PRIVATE/htaccess.prev"
  tr -d '\r' < "$HT" | awk '
    /^# (php -- BEGIN|BEGIN) cPanel-generated/ { keep = 1; print "" }
    keep { print }
    /^# (php -- END|END) cPanel-generated/ { keep = 0 }
  ' >> "$PRIVATE/htaccess.new"
fi

# ---------------------------------------------------------------- 4. public files
# index.html goes last, so a visitor never gets a page whose assets are missing.
while IFS= read -r f; do
  case "$f" in ''|index.html|.htaccess|enp-check.php) continue ;; esac
  mkdir -p "$PUBLIC/$(dirname "$f")"
  cp "$SRC/public/$f" "$PUBLIC/$f"
  chmod 644 "$PUBLIC/$f"
done < "$SRC/files.txt"
mv -f "$PRIVATE/htaccess.new" "$HT"
chmod 644 "$HT"
cp "$SRC/public/index.html" "$PUBLIC/index.html.new"
chmod 644 "$PUBLIC/index.html.new"
mv -f "$PUBLIC/index.html.new" "$PUBLIC/index.html"
chmod 755 "$PUBLIC" "$PUBLIC/api"
say "нийтийн файлууд → $PUBLIC"

# ---------------------------------------------------------------- 5. .env (looked at, never touched)
ENVFILE=""
for e in "$REPO/.env" "$HOME/repositories/enp/.env" "$PRIVATE/.env"; do
  if [ -f "$e" ]; then ENVFILE="$e"; break; fi
done
if [ -n "$ENVFILE" ]; then
  say ".env: $ENVFILE"
  case "$(stat -c %a "$ENVFILE" 2>/dev/null || echo 600)" in
    600|400) ;;
    *) say "анхааруулга: .env-ийн эрхийг 600 болгоно уу (File Manager → Permissions)" ;;
  esac
else
  say "анхааруулга: .env олдсонгүй. $REPO/.env үүсгэнэ үү."
fi
if [ -e "$PUBLIC/.env" ]; then say "АНХААР: $PUBLIC/.env нийтийн хавтаст байна — тэндээс зайлуулна уу!"; fi

# The public compatibility page exists only until .env is in place (or while
# the file enp-private/enable-check exists).
if [ -z "$ENVFILE" ] || [ -f "$PRIVATE/enable-check" ]; then
  cp "$SRC/public/enp-check.php" "$PUBLIC/enp-check.php"
  chmod 644 "$PUBLIC/enp-check.php"
  say "шалгах хуудас: /enp-check.php"
else
  rm -f "${PUBLIC:?}/enp-check.php"
fi

# ---------------------------------------------------------------- 6. report (never fails the deployment)
PHP=""
for p in ${PHP_CLI:-} /opt/cpanel/ea-php83/root/usr/bin/php /opt/cpanel/ea-php84/root/usr/bin/php \
         /opt/alt/php83/usr/bin/php /opt/alt/php84/usr/bin/php /usr/local/bin/php /usr/bin/php; do
  [ -x "$p" ] || continue
  if [ "$("$p" -r 'echo PHP_SAPI === "cli" && PHP_VERSION_ID >= 80300 ? "ok" : "no";' 2>/dev/null || true)" = "ok" ]; then PHP="$p"; break; fi
done
REPORT="$PRIVATE/backend/storage/logs/deploy.log"
mkdir -p "$(dirname "$REPORT")"
{
  echo "== $(date -u '+%Y-%m-%d %H:%M:%S') UTC  commit $(git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo '?')"
  if [ -n "$PHP" ]; then
    echo "PHP CLI: $PHP"
    echo "Cron команд (*/5 * * * *):"
    echo "$PHP $PRIVATE/backend/cron/jobs.php >> $PRIVATE/backend/storage/logs/cron.log 2>&1"
    "$PHP" "$PRIVATE/backend/cron/jobs.php" --check 2>&1 || true
  else
    echo "анхааруулга: PHP 8.3+ CLI олдсонгүй. Заавар: docs/CPANEL_DEPLOYMENT_MN.md"
  fi
} | tee "$REPORT" || true
say "АМЖИЛТТАЙ"

#!/bin/bash
# Rehearses .cpanel.yml in a temporary fake cPanel home (local only; no real server or .env).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export HOME="$(mktemp -d)"
R="$HOME/repositories/enp"; W="$HOME/enp.mn"; P="$HOME/enp-private"; BAD=0
ok() { if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1"; BAD=1; fi; }
# Runs the tasks exactly as written in .cpanel.yml, from the repository root.
deploy() { ( cd "$R" && sed -n 's/^    - //p' .cpanel.yml > "$HOME/tasks.sh" && bash -e "$HOME/tasks.sh" ) > "$HOME/out.txt" 2>&1; }

mkdir -p "$R/cpanel" "$W/.well-known/acme-challenge" "$W/other"
cp "$ROOT/.cpanel.yml" "$R/"; cp "$ROOT/cpanel/deploy.sh" "$R/cpanel/"; cp -R "$ROOT/cpanel/build" "$R/cpanel/build"
echo 'temporary page' > "$W/index.html"; echo token > "$W/.well-known/acme-challenge/t"; echo mine > "$W/other/file.txt"
printf '# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION BEGIN\r\nPassengerAppRoot "/home/x/app"\r\n# php -- BEGIN cPanel-generated handler, do not edit\r\nAddHandler application/x-httpd-ea-php83 .php\r\n# php -- END cPanel-generated handler, do not edit\r\n' > "$W/.htaccess"

echo "1. first deployment, no .env"
deploy; ok "succeeds" "[ $? = 0 ]"
ok "temporary index.html replaced" "grep -q '/assets/' '$W/index.html'"
ok ".well-known and foreign files kept" "[ -f '$W/.well-known/acme-challenge/t' ] && [ -f '$W/other/file.txt' ]"
ok "cPanel PHP handler kept once" "[ \$(grep -c 'x-httpd-ea-php83' '$W/.htaccess') = 1 ]"
ok "Passenger app removed" "! grep -q PassengerAppRoot '$W/.htaccess'"
ok "checker available" "[ -f '$W/enp-check.php' ]"
ok "only public files in the web root" "[ ! -e '$W/vendor' ] && [ ! -e '$W/.git' ] && [ ! -e '$W/backend' ] && [ \$(find '$W' -name '*.php' | wc -l) = 2 ]"

echo "2. with .env, deployed twice"
printf 'APP_ENV=production\nAPP_URL=https://enp.mn\nAPP_SECRET=%s\nDATABASE_URL=mysql://nobody:none@127.0.0.1:1/none\n' "$(printf 'x%.0s' {1..40})" > "$R/.env"
SUM="$(cksum < "$R/.env")"; echo log > "$P/backend/storage/logs/cron.log"
deploy; ok "succeeds" "[ $? = 0 ]"; deploy; ok "succeeds again" "[ $? = 0 ]"
ok ".env unchanged" "[ \"\$(cksum < '$R/.env')\" = '$SUM' ]"
ok ".env never copied" "[ -z \"\$(find '$W' '$P' -name .env)\" ]"
ok "cPanel PHP handler still once" "[ \$(grep -c 'x-httpd-ea-php83' '$W/.htaccess') = 1 ]"
ok "logs kept, previous release kept" "[ -f '$P/backend/storage/logs/cron.log' ] && [ -d '$P/backend.prev' ]"
ok "checker removed" "[ ! -e '$W/enp-check.php' ]"
ok "secrets not in the report" "! grep -rq 'xxxxxxxx' '$P/backend/storage/logs' '$HOME/out.txt'"
if command -v php > /dev/null; then
  ok "web entry point and cron read repositories/enp/.env" "[ \"\$(cd '$P/backend' && php -r 'require \"bootstrap.php\"; echo App\\Support\\Env::get(\"APP_URL\");')\" = https://enp.mn ]"
fi

echo "3. refuses bad targets before changing anything"
for t in "$R/public" "$HOME" "/srv/www" "$HOME/a/../../x"; do
  ( cd "$R" && DEPLOYPATH="$t" bash cpanel/deploy.sh ) > /dev/null 2>&1; ok "refused: ${t#"$HOME"}" "[ $? != 0 ]"
done
mv "$R/cpanel/build/public/index.html" "$HOME/kept.html"; deploy; ok "incomplete build refused" "[ $? != 0 ] && [ -s '$W/index.html' ]"
echo; [ $BAD = 0 ] && echo "ALL OK ($HOME)" || { echo "FAILED"; tail -5 "$HOME/out.txt"; }
exit $BAD

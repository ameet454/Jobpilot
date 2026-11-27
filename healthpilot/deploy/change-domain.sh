#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Move the app to a new domain on this VPS (nginx + certbot, as vps-setup.sh and
# docker-deploy.sh left it). Run as root in hPanel → VPS → Browser terminal:
#
#   bash change-domain.sh thaalify.com thaalify.in           # main domain first, then extra domains
#   bash change-domain.sh thaalify.com thaalify.in --check   # only show what it finds and would do
#
# Result
#   • https://<main domain> serves the app (same files and auto-updates as today).
#   • www.<main>, the extra domains and their www names redirect to it.
#   • The old address shows a "we've moved" page (public/moved.html) that carries each
#     visitor's saved data across, then sends them on; its old offline copy is retired.
#   • HTTPS certificates come from Let's Encrypt and renew automatically.
#
# A name is only set up once its DNS points here; run the same command again after
# adding a domain's DNS later. nginx files are backed up to /root/domain-backup-<date>/
# first, and if nginx rejects the new settings the old ones are put back.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

c_ok()   { printf '\033[32m✔ %s\033[0m\n' "$*"; }
c_info() { printf '\033[36m➜ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die()    { printf '\033[31m✘ %s\033[0m\n' "$*" >&2; exit 1; }

CHECK=""; NAMES_IN=()
for a in "$@"; do
  case "$a" in
    --check) CHECK=1 ;;
    -*) die "Unknown option: $a" ;;
    *) NAMES_IN+=("$(printf '%s' "$a" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##; s/^www\.//')") ;;
  esac
done
[ "${#NAMES_IN[@]}" -ge 1 ] || die "Usage: bash change-domain.sh newdomain.com [extra-domain ...] [--check]"
for n in "${NAMES_IN[@]}"; do
  printf '%s' "$n" | grep -qE '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' || die "Not a domain name: $n"
done
NEW="${NAMES_IN[0]}"; EXTRA=("${NAMES_IN[@]:1}")

[ "$(id -u)" -eq 0 ] || die "Run as root (or with sudo)."
command -v nginx >/dev/null || die "nginx is not installed on this server, so this script does not fit it. Send Claude: ss -ltnp | grep -E ':(80|443) '"
command -v certbot >/dev/null || die "certbot is missing. Install it with: apt-get install -y certbot python3-certbot-nginx"
PLUGINS="$(certbot plugins 2>/dev/null || true)"
case "$PLUGINS" in *"* nginx"*) ;; *) die "certbot's nginx plugin is missing. Install it with: apt-get install -y python3-certbot-nginx" ;; esac
NGX="${NGINX_DIR:-/etc/nginx}"; AVAIL="$NGX/sites-available"; ENABLED="$NGX/sites-enabled"
[ -d "$AVAIL" ] && [ -d "$ENABLED" ] || die "nginx has no sites-available/sites-enabled folders here. Send Claude: nginx -T | grep -nE 'server_name|root|include'"
MARK='# written by change-domain.sh'
STAMP="$(date +%Y%m%d-%H%M%S)"

# ── This server's addresses, and where each name points ─────────────────────
MY4="$( (hostname -I 2>/dev/null; curl -4 -s --max-time 5 https://api.ipify.org 2>/dev/null || true) | tr ' ' '\n' | grep -E '^[0-9]+(\.[0-9]+){3}$' | sort -u | tr '\n' ' ' || true)"
MY6="$( (hostname -I 2>/dev/null; curl -6 -s --max-time 5 https://api64.ipify.org 2>/dev/null || true) | tr ' ' '\n' | grep ':' | sort -u | tr '\n' ' ' || true)"
# Listen on IPv6 whenever the server has a public IPv6 address, so AAAA records that point here work.
LISTEN6=""; [ -n "$MY6" ] && LISTEN6=1
# The public IPv4 for the DNS instructions: ipify, else the default route's source (never a Docker bridge address).
PUB4="$( (curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true) | grep -xE '[0-9]+(\.[0-9]+){3}' || true)"
[ -n "$PUB4" ] || PUB4="$( (ip -4 route get 1.1.1.1 2>/dev/null || true) | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
[ -n "$PUB4" ] || PUB4="(this server's IP, shown in hPanel → VPS)"
is_private() { case "$1" in 10.*|192.168.*|127.*|169.254.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*) return 0 ;; esac; return 1; }
WHY=""
points_here() {
  local h="$1" a6 ip a4
  a4="$( (getent ahostsv4 "$h" 2>/dev/null || true) | awk '{print $1}' | sort -u | tr '\n' ' ')"
  a6="$( (getent ahostsv6 "$h" 2>/dev/null || true) | awk '{print $1}' | grep -v '^::ffff:' | sort -u | tr '\n' ' ' || true)"
  [ -n "$a4" ] || { WHY="no A record yet"; return 1; }
  for ip in $a4; do is_private "$ip" && { WHY="its A record is a private address ($ip); use $PUB4"; return 1; }; done
  for ip in $a4; do case " $MY4 " in *" $ip "*) ;; *) WHY="its A record points to ${a4% }, not this server ($PUB4)"; return 1 ;; esac; done
  for ip in $a6; do case " $MY6 " in *" $ip "*) ;; *) WHY="it also has an IPv6 (AAAA) record, $ip, that is not this server: delete that AAAA record"; return 1 ;; esac; done
  return 0
}

# ── Where the app is served today ───────────────────────────────────────────
MAIN="$AVAIL/$NEW"; REDIR="$AVAIL/$NEW-redirects"
# Done only once certbot has installed HTTPS into it (a run stopped during certbot is redone).
MAIN_DONE=""; [ -e "$ENABLED/$NEW" ] && grep -q "$MARK" "$MAIN" 2>/dev/null && grep -q 'ssl_certificate' "$MAIN" && MAIN_DONE=1
OLD_SITE=""
for f in "$ENABLED"/*; do
  [ -f "$f" ] || continue
  grep -q "$MARK" "$f" && continue
  grep -qE '^[[:space:]]*root[[:space:]]+[^;]*healthpilot' "$f" || continue
  if grep -q 'ssl_certificate' "$f"; then OLD_SITE="$f"; break; fi
  [ -z "$OLD_SITE" ] && OLD_SITE="$f"
done
if [ -z "$MAIN_DONE" ] && [ -z "$OLD_SITE" ]; then
  die "Could not find the nginx site that serves the app (a file in $ENABLED with 'root …healthpilot…'). Send Claude: ls -l $ENABLED; grep -nE 'server_name|root' $ENABLED/*"
fi

SRC="${OLD_SITE:+$(readlink -f "$OLD_SITE")}"; [ -z "$SRC" ] && SRC="$MAIN"
WEBROOT="$(grep -m1 -E '^[[:space:]]*root[[:space:]]+' "$SRC" | sed -E 's/^[[:space:]]*root[[:space:]]+([^;]+);.*/\1/')"
[ -f "$WEBROOT/index.html" ] || die "The app's folder $WEBROOT has no index.html."
PHP_SOCK="$(grep -m1 -oE 'fastcgi_pass[[:space:]]+unix:[^;]+' "$SRC" | sed 's/.*unix://' || true)"
[ -z "$PHP_SOCK" ] && PHP_SOCK="$(ls /run/php/php*-fpm.sock 2>/dev/null | sort -V | tail -1 || true)"

OLD_NAMES=""; OLD_CERT=""; OLD_KEY=""; OLD_SSL_INC=""; OLD_DH=""
if [ -n "$OLD_SITE" ]; then
  OLD_NAMES="$(grep -E '^[[:space:]]*server_name[[:space:]]' "$SRC" | sed -E 's/^[[:space:]]*server_name[[:space:]]+//; s/;.*//' | tr ' \t' '\n\n' \
    | grep -vE "^(_|localhost|)$" | grep -vxF -e "$NEW" -e "www.$NEW" | sort -u | tr '\n' ' ' || true)"
  OLD_CERT="$(grep -m1 -E '^[[:space:]]*ssl_certificate[[:space:]]' "$SRC" | awk '{print $2}' | tr -d ';' || true)"
  OLD_KEY="$(grep -m1 -E '^[[:space:]]*ssl_certificate_key[[:space:]]' "$SRC" | awk '{print $2}' | tr -d ';' || true)"
  OLD_SSL_INC="$(grep -m1 -oE 'include[[:space:]]+/etc/letsencrypt/options-ssl-nginx\.conf' "$SRC" || true)"
  OLD_DH="$(grep -m1 -oE 'ssl_dhparam[[:space:]]+[^;]+' "$SRC" || true)"
fi

# Names that redirect to the main domain: www.<main>, the extra domains and their www.
WANT=("www.$NEW"); for d in "${EXTRA[@]}"; do [ "$d" = "$NEW" ] || WANT+=("$d" "www.$d"); done
ALIASES=(); SKIPPED=()
for h in "${WANT[@]}"; do
  if points_here "$h"; then ALIASES+=("$h"); else SKIPPED+=("$h: $WHY"); fi
done

echo "──── What this server has ────"
echo "App files:        $WEBROOT (release $(basename "$(readlink -f "$WEBROOT")" | cut -c1-7))"
echo "This server:      $PUB4"
if [ -n "$MAIN_DONE" ]; then echo "Main domain:      $NEW is already set up ($MAIN)"
else echo "Today's site:     $SRC, serving: ${OLD_NAMES:-?}"; fi
if points_here "$NEW"; then NEW_OK=1; echo "$NEW:  points here ✔"; else NEW_OK=""; echo "$NEW:  NOT ready ($WHY)"; fi
for h in "${ALIASES[@]}"; do echo "$h:  points here ✔ (will redirect to $NEW)"; done
for s in "${SKIPPED[@]}"; do echo "${s%%:*}:  skipped (${s#*: })"; done
echo "──────────────────────────────"
if [ -n "$CHECK" ]; then
  [ -n "$NEW_OK" ] && echo "Ready. Run the same command without --check to switch." \
    || echo "Not ready: in hPanel → Domains → $NEW → DNS records, set the A records for @ and www to $PUB4 (and delete any AAAA records), wait a few minutes, then check again."
  exit 0
fi
[ -n "$NEW_OK" ] || die "$NEW does not point to this server yet ($WHY). In hPanel → Domains → $NEW → DNS records, set the A records for @ and www to $PUB4, wait a few minutes, then run this again. Nothing was changed."

# ── Safety net ──────────────────────────────────────────────────────────────
BK="${BACKUP_ROOT:-/root}/domain-backup-$STAMP"
mkdir -p "$BK" && cp -a "$AVAIL" "$ENABLED" "$BK/"
c_ok "Backed up nginx sites to $BK"
restore() {
  rm -rf "$AVAIL" "$ENABLED" && cp -a "$BK/sites-available" "$BK/sites-enabled" "$NGX/"
  if nginx -t >/dev/null 2>&1; then systemctl reload nginx 2>/dev/null || nginx -s reload || true
  else c_warn "nginx also rejects the restored settings, so something else is wrong with nginx. Send Claude: nginx -t"; fi
  return 0
}
apply() {
  local out
  if out="$(nginx -t 2>&1)"; then systemctl reload nginx 2>/dev/null || nginx -s reload
  else printf '%s\n' "$out"; restore; die "nginx did not accept the new settings, so the old ones were put back. Send Claude the lines above."; fi
}
listen() { printf '    listen %s;\n' "$1"; [ -n "$LISTEN6" ] && printf '    listen [::]:%s;\n' "$1"; return 0; }
https_ok() { # does this server answer https://$1 with a certificate that is valid for that name?
  curl -fsS --noproxy '*' --max-time 10 --resolve "$1:443:127.0.0.1" -o /dev/null "https://$1/" 2>/dev/null
}
FAIL=""
same_app() { # does https://$1 (answered by this server) serve the app's current index.html?
  local want got
  want="$(md5sum < "$WEBROOT/index.html" | cut -c1-32)"
  got="$(curl -sk --noproxy '*' --max-time 10 --resolve "$1:443:127.0.0.1" "https://$1/" | md5sum | cut -c1-32)"
  [ "$want" = "$got" ]
}

# ── 1. The main domain serves the app ───────────────────────────────────────
if [ -z "$MAIN_DONE" ]; then
  {
    echo "$MARK on $STAMP: the app on $NEW"
    echo "server {"
    listen 80
    cat <<NGINX
    server_name $NEW;
    root $WEBROOT;
    index index.html;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    client_max_body_size 3m;

    # Optional AI endpoint (PHP). The key file and .htaccess are never served.
    location ~ ^/api/(config|config\.example)\.php\$ { return 404; }
    location ~ /\.ht { return 404; }
    location = /api/coach { rewrite ^ /api/coach.php last; }
NGINX
    if [ -n "$PHP_SOCK" ]; then cat <<NGINX
    location = /api/coach.php {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:$PHP_SOCK;
        fastcgi_read_timeout 60s;
    }
NGINX
    else echo '    location = /api/coach.php { return 503; }'; fi
    cat <<'NGINX'
    location ~ \.php$ { return 404; }

    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; try_files $uri =404; }
    location = /sw.js { add_header Cache-Control "no-cache"; try_files $uri =404; }
    location = /index.html { add_header Cache-Control "no-cache"; }

    # Single-page app
    location / { try_files $uri $uri/ /index.html; }
}
NGINX
  } > "$MAIN"
  ln -sfn "$MAIN" "$ENABLED/$NEW"
  apply
  c_info "Requesting the HTTPS certificate for $NEW…"
  if ! certbot --nginx --non-interactive --keep-until-expiring --redirect --cert-name "$NEW" -d "$NEW"; then
    rm -f "$ENABLED/$NEW"; apply
    die "Let's Encrypt did not issue a certificate for $NEW (its reason is above). Nothing else was changed; the old address still works."
  fi
  same_app "$NEW" && c_ok "https://$NEW serves the app" || c_warn "https://$NEW answers, but not with the app's current page; check it in a browser."
fi

# ── 2. The old address shows the "we've moved" page ─────────────────────────
# Only once the new address works over HTTPS, and only once this release has the moved page:
# otherwise the old address keeps serving the app as before.
MOVE_OLD=""
if [ -n "$OLD_SITE" ] && [ -n "$OLD_NAMES" ]; then
  if ! https_ok "$NEW"; then
    FAIL=1; c_warn "https://$NEW does not answer with a valid certificate yet, so the old address was left as it is."
  elif [ ! -f "$WEBROOT/moved.html" ] || [ ! -f "$WEBROOT/sw-retire.js" ]; then
    FAIL=1; c_warn "The app update with the \"we've moved\" page is not on this server yet, so the old address was left as it is. Run this command again in a few minutes."
  else MOVE_OLD=1; fi
fi
if [ -n "$MOVE_OLD" ]; then
  first="${OLD_NAMES%% *}"; MOVEDF="$AVAIL/$first-moved"
  {
    echo "$MARK on $STAMP: old address → \"we've moved\" page that carries saved data to https://$NEW"
    echo "server {"
    listen 80
    echo "    server_name ${OLD_NAMES% };"
    echo '    location / { return 301 https://$host$request_uri; }'
    echo "}"
    if [ -n "$OLD_CERT" ] && [ -n "$OLD_KEY" ]; then
      echo "server {"
      listen "443 ssl"
      echo "    server_name ${OLD_NAMES% };"
      echo "    ssl_certificate $OLD_CERT;"
      echo "    ssl_certificate_key $OLD_KEY;"
      [ -n "$OLD_SSL_INC" ] && echo "    $OLD_SSL_INC;"
      [ -n "$OLD_DH" ] && echo "    $OLD_DH;"
      cat <<NGINX
    root $WEBROOT;
    add_header X-Content-Type-Options nosniff always;
    # The page reads this browser's saved data for this address, so it must be served here, not redirected.
    location = /moved.html { add_header Cache-Control "no-cache"; }
    location = /icon.svg { }
    # Replaces the old offline copy (service worker) so returning visitors are not stuck on it.
    location = /sw.js { add_header Cache-Control "no-cache"; try_files /sw-retire.js =404; }
    location / { rewrite ^ /moved.html last; }
}
NGINX
    fi
  } > "$MOVEDF"
  rm -f "$OLD_SITE"
  ln -sfn "$MOVEDF" "$ENABLED/$(basename "$MOVEDF")"
  apply
  c_ok "Old address (${OLD_NAMES% }) now shows the \"we've moved\" page. Its old settings: $BK/sites-available"
fi

# ── 3. www and extra domains redirect to the main domain ────────────────────
WANT_SET="$(printf '%s\n' "${ALIASES[@]}" | sort -u | tr '\n' ' ')"
HAVE_SET=""
if [ -e "$ENABLED/$NEW-redirects" ] && grep -q 'ssl_certificate' "$REDIR" 2>/dev/null; then
  HAVE_SET="$(grep -m1 -E '^[[:space:]]*server_name[[:space:]]' "$REDIR" | sed -E 's/^[[:space:]]*server_name[[:space:]]+//; s/;.*//' | tr ' \t' '\n\n' | grep . | sort -u | tr '\n' ' ' || true)"
fi
if [ "${#ALIASES[@]}" -gt 0 ] && [ "$WANT_SET" = "$HAVE_SET" ]; then
  c_ok "${ALIASES[*]} already redirect to https://$NEW"
elif [ "${#ALIASES[@]}" -gt 0 ]; then
  {
    echo "$MARK on $STAMP: these names redirect to https://$NEW"
    echo "server {"
    listen 80
    echo "    server_name ${ALIASES[*]};"
    echo "    location / { return 301 https://$NEW\$request_uri; }"
    echo "}"
  } > "$REDIR"
  ln -sfn "$REDIR" "$ENABLED/$NEW-redirects"
  apply
  c_info "Requesting the HTTPS certificate for ${ALIASES[*]}…"
  DARGS=(); for h in "${ALIASES[@]}"; do DARGS+=(-d "$h"); done
  if certbot --nginx --non-interactive --keep-until-expiring --no-redirect --cert-name "$NEW-redirects" "${DARGS[@]}"; then
    c_ok "${ALIASES[*]} redirect to https://$NEW"
  else
    if [ -f "$BK/sites-available/$NEW-redirects" ]; then
      cp -a "$BK/sites-available/$NEW-redirects" "$REDIR"; apply   # names that had HTTPS keep it
      c_warn "No certificate for the new names yet (reason above), so the redirects were left as they were. Run this command again later."
    else
      c_warn "No certificate for ${ALIASES[*]} yet (reason above): they redirect over http only. Run this command again later."
    fi
  fi
fi

# ── 4. Check ────────────────────────────────────────────────────────────────
echo; echo "──── Check (answered by this server) ────"
if https_ok "$NEW" && same_app "$NEW"; then c_ok "https://$NEW → the app, valid certificate"
else FAIL=1; c_warn "https://$NEW → not the app with a valid certificate"; fi
for h in "${ALIASES[@]}"; do
  r="$(curl -sk --noproxy '*' --max-time 10 --resolve "$h:443:127.0.0.1" -o /dev/null -w '%{http_code} %{redirect_url}' "https://$h/" || true)"
  case "$r" in 301\ https://$NEW/*) c_ok "https://$h → https://$NEW" ;; *) FAIL=1; c_warn "https://$h → $r (no working HTTPS redirect yet)" ;; esac
done
# The old names: from this run, or from a "moved" site an earlier run wrote (so a re-run checks them too).
CHECK_OLD="$OLD_NAMES"
if [ -z "$MOVE_OLD" ]; then
  CHECK_OLD=""
  for f in "$ENABLED"/*-moved; do
    [ -f "$f" ] && grep -q "$MARK" "$f" || continue
    CHECK_OLD="$CHECK_OLD $(grep -m1 -E '^[[:space:]]*server_name[[:space:]]' "$f" | sed -E 's/^[[:space:]]*server_name[[:space:]]+//; s/;.*//' || true)"
  done
fi
for h in $CHECK_OLD; do
  body="$(curl -sk --noproxy '*' --max-time 10 --resolve "$h:443:127.0.0.1" "https://$h/" 2>/dev/null || true)"
  case "$body" in *'name="thaalify-moved"'*) c_ok "https://$h → \"we've moved\" page" ;; *) FAIL=1; c_warn "https://$h → not the \"we've moved\" page" ;; esac
done
for s in "${SKIPPED[@]}"; do c_warn "Not set up: ${s%%:*} (${s#*: }). Fix its DNS, then run this command again."; done
echo "─────────────────────────────────────────"
if [ -n "$FAIL" ]; then
  printf '\033[31m✘ Not finished: see the warnings above. Fix them, then run the same command again (it is safe to repeat).\033[0m\n'
else
  c_ok "Done. Open https://$NEW"
fi
echo "  • Pushing to GitHub still deploys automatically; certificates renew automatically."
echo "  • Undo: rm -rf $AVAIL $ENABLED && cp -a $BK/sites-available $BK/sites-enabled $NGX/ && systemctl reload nginx"
[ -z "$FAIL" ] || exit 1

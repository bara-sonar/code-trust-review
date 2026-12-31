#!/bin/bash
#@@HEADER@@
#
# Reads your SonarQube through its Web API (GET only) and writes code-trust-review-data.json in the current folder.
# Then open https://bara-sonar.github.io/code-trust-review/ (or code-trust-review.html) and drop that file in.
#
#   bash collect.sh                              asks for the address and the token
#   bash collect.sh sonarqube.example.com        SonarQube Server at this address
#   bash collect.sh --cloud my-org --region us   SonarQube Cloud; the region is eu (default) or us
# No chmod is needed. The token is never an argument: it is asked at a hidden prompt, or read from SONAR_TOKEN.
#
# Unattended: SONAR_URL, SONAR_TOKEN; SONAR_ORG and SONAR_REGION (eu or us) for SonarQube Cloud.
# Optional: SONAR_CA_FILE (PEM, used instead of curl's certificates), SONAR_SAMPLE (projects examined one by one).
# HTTPS_PROXY and NO_PROXY are honoured by curl.
# The token is handed to curl on its input: it is never in a file, in the output or in a process's arguments.
# Everything is inside one block, so that bash reads it all before it runs any of it: a download that stops half way
# (curl ... | bash) runs nothing.
{
set +x
set -o pipefail
export LC_ALL=C
umask 077
out=code-trust-review-data.json

say() { printf '%s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

# ---- one request

# fetch URL [anonymous]: sets status (000: no answer), failure and rc; the answer is in $T/body.
# Redirects are followed on the same origin only, so that the token never travels to another one.
fetch() {
  local address=$1 origin hop=0 location
  origin=$(printf '%s' "$address" | sed -E 's#^([a-z]+://[^/?]+).*#\1#')
  while :; do
    : > "$T/body"
    : > "$T/head"
    status=$({ [ -n "$2" ] || printf 'header = "Authorization: Bearer %s"\n' "$token"; } |
      curl -q -sS -g --config - --connect-timeout 30 --max-time 60 ${SONAR_CA_FILE:+--cacert "$SONAR_CA_FILE"} \
        -H 'Accept: application/json' -D "$T/head" -o "$T/body" -w '%{http_code}' "$address" 2> "$T/error")
    rc=$? failure=
    case $rc in 0) ;; 28) status=000 failure=TimeoutError ;; 18 | 52 | 56) status=000 failure=OSError ;; *) status=000 failure=URLError ;; esac
    case $status in 301 | 302 | 303 | 307 | 308) ;; *) return ;; esac
    location=$(grep -i '^location:' "$T/head" | tail -n 1 | sed 's/^[^:]*:[[:space:]]*//' | tr -d '\r')
    case $location in "$origin"/*) address=$location ;; //*) return ;; /*) address=$origin$location ;; *) return ;; esac
    hop=$((hop + 1))
    [ $hop -le 10 ] || return
  done
}

# Add the answer to the bundle.
record() {
  printf '%s\n{"url":"%s",' "$separator" "$1" >> "$T/bundle"
  separator=,
  if [ -n "$failure" ]; then
    printf '"error":"%s"}' "$failure" >> "$T/bundle"
  else
    printf '"status":%s,"body":"' "$status" >> "$T/bundle"
    case $status in 2??) tr '\000-\037' ' ' < "$T/body" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\n' >> "$T/bundle" ;; esac
    printf '"}' >> "$T/bundle"
  fi
}

# One GET: recorded, and kept for the steps that follow. True when it worked.
get() {
  fetch "$1"
  requests=$((requests + 1))
  if [[ $status == 2?? ]]; then
    # a server or proxy that echoes the token must not get it into the file
    printf '%s' "$token" | grep -qF -f /dev/stdin "$T/body" && echo '{}' > "$T/body"
    if [ -n "$match" ]; then
      if grep -Eqi "$match" "$T/body"; then printf '%s' "$yes"; else printf '%s' "$no"; fi > "$T/kept"
      mv "$T/kept" "$T/body"
    fi
  else
    failed=$((failed + 1))
  fi
  record "$1"
  [[ $status == 2?? ]] || return 1
  { tr '\000-\037' ' ' < "$T/body"; echo; } >> "$T/s/$id"
}

# ---- reading answers: no JSON parser, only the string values of one key

# Text of JSON strings, one per line -> percent-encoded UTF-8.
encode() {
  awk 'function pct(b) { return sprintf("%%%02X", b) }
    function point(n, c) {
      if (n < 128) { c = sprintf("%c", n); return c ~ /[A-Za-z0-9_.~-]/ ? c : pct(n) }
      if (n < 2048) return pct(192 + int(n / 64)) pct(128 + n % 64)
      if (n < 65536) return pct(224 + int(n / 4096)) pct(128 + int(n / 64) % 64) pct(128 + n % 64)
      return pct(240 + int(n / 262144)) pct(128 + int(n / 4096) % 64) pct(128 + int(n / 64) % 64) pct(128 + n % 64)
    }
    function hex(s, i, n) { for (i = 1; i <= 4; i++) n = n * 16 + index("0123456789abcdef", tolower(substr(s, i, 1))) - 1; return n }
    BEGIN { for (i = 1; i < 256; i++) byte[sprintf("%c", i)] = i }
    { r = ""
      for (i = 1; i <= length($0); i++) {
        c = substr($0, i, 1)
        if (c != "\\") { r = r (byte[c] < 128 ? point(byte[c]) : pct(byte[c])); continue }
        c = substr($0, ++i, 1)
        if (c != "u") { r = r point(c == "n" ? 10 : c == "t" ? 9 : c == "r" ? 13 : c == "b" ? 8 : c == "f" ? 12 : byte[c]); continue }
        n = hex(substr($0, i + 1, 4)); i += 4
        if (n >= 55296 && n < 56320) { n = 65536 + (n - 55296) * 1024 + hex(substr($0, i + 3, 4)) - 56320; i += 6 }
        r = r point(n)
      }
      print r }'
}

# values 'STEPS' 'KEYS': the strings under the first key found, in the first step that has any, encoded.
values() {
  local source key found
  for source in $1; do
    for key in $2; do
      found=$(grep -Eo "\"$key\"[[:space:]]*:[[:space:]]*\"([^\"\\\\]|\\\\.)*\"" "$T/s/$source" 2> /dev/null |
        sed -e "s/^\"$key\"[[:space:]]*:[[:space:]]*\"//" -e 's/"$//')
      if [ -n "$found" ]; then printf '%s\n' "$found" | encode; return; fi
    done
  done
}

# var NAME STEPS KEYS: a value used in later addresses.
var() { printf -v "v_$1" '%s' "$(values "$2" "$3" | head -n 1)"; }

# named_like NAME OBJECTS-STEP PATTERN STEPS KEYS: the values named like the "key" of an object matching PATTERN
# (the same name, or with four letters or more one starting with the other), sorted and comma-joined.
named_like() {
  printf -v "v_$1" '%s' "$({
    sed $'s/{"/\\\n{"/g' "$T/s/$2" 2> /dev/null | grep -E "$3" | grep -Eo '"key" *: *"[^"]*"' | sed 's/^.*: *"/object /; s/"$//'
    values "$4" "$5" | sed 's/^/value /'
  } | awk '$1 == "object" { seen[tolower($2)] = 1; next }
      { b = tolower($2)
        for (a in seen) if (a == b || (length(a) >= 4 && (index(b, a) == 1 || index(a, b) == 1))) { print $2; next } }' |
    sort -u | awk '{ s = s (NR > 1 ? "%2C" : "") $0 } END { print s }')"
}

# The numbers above zero under a key in the latest answer.
numbers() { grep -Eo "\"$1\"[[:space:]]*:[[:space:]]*[0-9]+" "$T/body" | grep -Eo '[1-9][0-9]*$'; }

# ---- one step of the plan

# Make the step's request with $1 as {item}, all pages of it when the step is paged.
request() {
  local q=$query name value address n=1 style key ps cap paging total size
  q=${q//\{item\}/$1}
  for name in org project take orgId repositories; do
    value=v_$name
    q=${q//\{$name\}/${!value}}
  done
  case "&$q&" in *=\&*) return ;; esac # a value that could not be read: no call
  case $path in @*) address=$api/${path#@} ;; *) address=$url/$path ;; esac
  [ -z "$scoped" ] || [ -z "$v_org" ] || q=$q${q:+&}organization=$v_org
  if [ -z "$page" ]; then get "$address${q:+?$q}"; return; fi
  IFS=: read -r style key ps cap <<< "$page"
  cap=${cap/\{take\}/$v_take}
  while :; do
    if [ "$style" = v2 ]; then paging="pageIndex=$n&pageSize=$ps"; else paging="p=$n&ps=$ps"; fi
    get "$address?$paging${q:+&$q}" || break
    grep -Eq "\"$key\"[[:space:]]*:[[:space:]]*\[" "$T/body" || break
    grep -Eq "\"$key\"[[:space:]]*:[[:space:]]*\[[[:space:]]*\]" "$T/body" && break
    total=$(numbers total | sort -n | tail -n 1)
    size=$({ echo "$ps"; numbers pageSize; } | sort -n | head -n 1) # the server may give less than asked
    [ $((n * size)) -lt "${total:-0}" ] && [ $((n * size)) -lt "$cap" ] || break
    n=$((n + 1))
  done
}

step() {
  local id= only= path= query= page= from= pick= limit= join= atMost= over= unless= match= yes= no= scoped= count item
  local "$@"
  case $only in server) [ -z "$v_org" ] || return 0 ;; cloud) [ -n "$v_org" ] || return 0 ;; esac
  : > "$T/s/$id"
  [ -n "$v_project" ] || say "  $id"
  [ -z "$unless" ] || ! grep -Eq '\[[[:space:]]*\{' "$T/s/$unless" 2> /dev/null || return 0
  if [ -z "$from" ]; then request ""; return 0; fi
  values "$from" "$pick" | { if [ -n "$limit" ]; then head -n "$limit"; else cat; fi; } > "$T/items.$id"
  count=$(($(wc -l < "$T/items.$id")))
  [ -z "$atMost" ] || [ $count -le "$atMost" ] || return 0
  [ -z "$over" ] || [ $count -gt "$over" ] || return 0
  if [ -n "$join" ]; then
    [ "$join" -gt 0 ] || join=1000000
    awk -v n="$join" '{ s = s (s == "" ? "" : "%2C") $0 } NR % n == 0 { print s; s = "" } END { if (s != "") print s }' \
      "$T/items.$id" > "$T/joined"
    mv "$T/joined" "$T/items.$id"
  fi
  while read -r item <&4; do request "$item"; done 4< "$T/items.$id"
}

# deep_dive 'STEPS that list the projects' NEWEST-STEP: per_project for each project to look at closely.
deep_dive() {
  local total n=0
  values "$1" key > "$T/all"
  if [ $(($(wc -l < "$T/all"))) -gt "$v_take" ]; then
    values "$2" key | head -n "$v_take" > "$T/chosen"
    if [ ! -s "$T/chosen" ]; then
      say "Warning: the newest projects could not be listed; the first $v_take are examined instead."
      head -n "$v_take" "$T/all" > "$T/chosen"
    fi
  else
    cp "$T/all" "$T/chosen"
  fi
  total=$(($(wc -l < "$T/chosen")))
  while read -r v_project <&3; do
    n=$((n + 1))
    say "  project $n of $total"
    per_project
  done 3< "$T/chosen"
  v_project=
}

# ---- the collection plan (generated)

#@@PLAN@@

# ---- ask, connect, collect, write

# The arguments win over the environment. An argument that is not understood is not repeated: it could be a token.
usage='Usage: bash collect.sh [ADDRESS | --cloud ORGANIZATION [--region eu|us]]. The token is not an argument.'
arg_url= arg_org= arg_region=
while [ $# -gt 0 ]; do
  case $1 in
    --cloud) [ -n "${2:-}" ] || die "$usage"; arg_org=$2; shift 2 ;;
    --region) case ${2:-} in [eE][uU] | [uU][sS]) arg_region=$2 ;; *) die "$usage" ;; esac; shift 2 ;;
    -h | --help) say "$usage"; exit 0 ;;
    -*) die "$usage" ;;
    *) [ -z "$arg_url" ] && [ -n "$1" ] || die "$usage"; arg_url=$1; shift ;;
  esac
done
[ -z "$arg_url" ] || [ -z "$arg_org" ] || die "$usage"

# Questions are asked on the terminal: with curl ... | bash, the input is the script itself.
terminal() {
  if [ -t 0 ]; then exec 5<&0; else { exec 5< /dev/tty; } 2> /dev/null; fi
}

command -v curl > /dev/null || die "curl is needed."
token=${SONAR_TOKEN:-}
unset SONAR_TOKEN
v_org=${SONAR_ORG:-} url=${SONAR_URL:-} region=${arg_region:-${SONAR_REGION:-}}
[ -z "$arg_url" ] || { url=$arg_url v_org=; }
# --cloud is SonarQube Cloud, whatever SONAR_URL says (SONAR_API_URL with it: another Cloud host, as the tests use)
[ -z "$arg_org" ] || { v_org=$arg_org; [ -n "${SONAR_API_URL:-}" ] || url=; }
if [ -z "$url" ] && [ -z "$v_org" ]; then
  terminal || die "There is no terminal to ask on. Give the address (or --cloud ORGANIZATION) and set SONAR_TOKEN."
  read -r -p "SonarQube Server address (leave empty for SonarQube Cloud): " url <&5
  if [ -z "$url" ]; then
    read -r -p "SonarQube Cloud region, eu or us [eu]: " region <&5
    read -r -p "SonarQube Cloud organization key: " v_org <&5
    [ -n "$v_org" ] || die "An address or an organization key is needed."
  fi
fi
[[ $v_org =~ ^[A-Za-z0-9_.-]*$ ]] || die "That is not an organization key."
[ -n "$url" ] || case $region in [uU][sS]) url=https://sonarqube.us ;; *) url=https://sonarcloud.io ;; esac
while [ "${url%/}" != "$url" ]; do url=${url%/}; done
case $url in '' | *[[:space:]]* | *@* | *\?* | *\#* | *\"* | *\\*)
  die "Enter only the address of the SonarQube home page, for example sonarqube.example.com" ;;
esac
scheme_given=1
case $url in http://* | https://*) ;; *://*) die "The address must start with http:// or https://" ;; *) scheme_given= url=https://$url ;; esac
if [ -z "$token" ]; then
  terminal || die "There is no terminal to type the token in. Set SONAR_TOKEN from your secret store, or run this in a terminal."
  read -r -s -p "Token (nothing shows while you type or paste): " token <&5
  say ""
fi
[[ $token =~ ^[A-Za-z0-9_.=+/-]+$ ]] || die "That does not look like a token."

T=$(mktemp -d "${TMPDIR:-/tmp}/code-trust-review.XXXXXX") || die "No temporary folder."
trap 'rm -rf "$T"' EXIT
mkdir "$T/s"
: > "$T/bundle"
separator= requests=0 failed=0 https_failed=false
v_project= v_orgId= v_repositories=
sample=${SONAR_SAMPLE:-$default_sample}
[[ $sample =~ ^[0-9]+$ ]] || die "SONAR_SAMPLE must be a number."
collected=$(date -u +%Y-%m-%dT%H:%M:%S+0000)

# https first. http only when no connection can be made, never because of a certificate that is not trusted.
check=api/authentication/validate
fetch "$url/$check"
if [ -z "$scheme_given" ] && [ -z "$v_org" ]; then
  case $rc in 6 | 7 | 35) no_https=1 ;; 28) no_https=$(grep -ci 'connect' "$T/error" | grep -v '^0$') ;; *) no_https= ;; esac
  if [ -n "$no_https" ]; then
    url=http://${url#https://} https_failed=true
    fetch "$url/$check" anonymous # without the token first: a port that only redirects must not receive it
    case $rc:$status in 0:3??) die "Could not reach ${url#http://} over https or http. Check the address (VPN, proxy)." ;; 0:*) ;;
      *) die "Could not reach ${url#http://} over https or http. Check the address (VPN, proxy)." ;; esac
    say "WARNING: https did not answer, so plain http is used: your token and data travel unencrypted."
  fi
fi
api=${SONAR_API_URL:-$(printf '%s' "$url" | sed 's#://#://api.#')}
api=${api%/}
v_take=$((sample + margin))

id=validate match=
get "$url/$check"
grep -Eq '^[[:space:]]*\{[[:space:]]*"valid"[[:space:]]*:[[:space:]]*true[[:space:]]*\}[[:space:]]*$' "$T/body" ||
  die "Could not authenticate against $url: check the address and the token. $(cat "$T/error")"

say "Collecting..."
collect

org_json=null
[ -z "$v_org" ] || org_json="\"$v_org\""
{
  printf '{"format":"code-trust-review-responses","version":1,"url":"%s","apiUrl":"%s","org":%s,' "$url" "$api" "$org_json"
  printf '"triedHttps":%s,"collectedAt":"%s","sample":%s,"responses":[' "$https_failed" "$collected" "$sample"
  cat "$T/bundle"
  printf '\n]}\n'
} > "$out" || die "$out could not be written."
say ""
say "Done: $PWD/$out ($requests requests, $failed not answered: optional ones are expected)."
say "It holds configuration, project names and user names from your SonarQube. It does not hold the token."
say "Now open https://bara-sonar.github.io/code-trust-review/ (or code-trust-review.html) and drop $out into it."
exit 0
}

#!/usr/bin/env bash
# Has Mozilla sign the Firefox extension, so that every Firefox can install it.
# Output: extension/signed/ with the .xpi and firefox-updates.json, which
# installed copies read to update themselves. Attach both to the release.
#
#   npm run extension:sign                 submit this version and wait
#   npm run extension:sign -- --list       the same, and publish it on
#                                          addons.mozilla.org (see store/)
#   npm run extension:sign -- file.xpi     use a file signed earlier, downloaded
#                                          from addons.mozilla.org
#
# Mozilla signs each version number once, so run this on the commit to be tagged.
set -euo pipefail
channel=unlisted
build=()
extra=()
if [ "${1:-}" = --list ]; then
  shift
  channel=listed
  build=(-- --store)
  extra=(--amo-metadata extension/store/listing.json)
fi
cd "$(dirname "$0")/.."

version=$(node -p 'require("./package.json").version')
id=$(sed -n 's/.*gecko: { id: "\([^"]*\)".*/\1/p' extension/build.mjs)
repo=https://github.com/VanguardArts/Leaflet
out=extension/signed
name="Leaflet_${version}_firefox-extension.xpi"
credentials="${XDG_CONFIG_HOME:-$HOME/.config}/leaflet/mozilla-api.env"
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
file="$work/$name"

if [ $# -gt 0 ]; then
  cp -- "$1" "$file"
else
  if [ -n "$(git status --porcelain)" ]; then
    echo "Commit your changes first: Mozilla gets the source of the last commit." >&2
    exit 1
  fi
  if [ -z "${WEB_EXT_API_KEY:-}" ] && [ ! -f "$credentials" ]; then
    echo "Create a key at https://addons.mozilla.org/developers/addon/api/key/"
    read -rp "JWT issuer: " key
    read -rsp "JWT secret (not shown): " secret
    echo
    [ -n "$key" ] && [ -n "$secret" ] || { echo "Both are needed." >&2; exit 1; }
    mkdir -p "$(dirname "$credentials")"
    (umask 077 && printf 'WEB_EXT_API_KEY=%q\nWEB_EXT_API_SECRET=%q\n' "$key" "$secret" > "$credentials")
    echo "Saved in $credentials, readable only by you."
  fi
  if [ -z "${WEB_EXT_API_KEY:-}" ]; then . "$credentials"; fi
  # web-ext reads these itself, which keeps them out of the process list.
  export WEB_EXT_API_KEY WEB_EXT_API_SECRET

  npm run --silent extension "${build[@]}"
  git archive --format=zip -o "$work/source.zip" HEAD
  npx --yes web-ext@10 sign --channel "$channel" "${extra[@]}" --no-input \
    --source-dir extension/dist/firefox --artifacts-dir "$work/signed" \
    --upload-source-code "$work/source.zip" --approval-timeout 1800000 || {
    echo "Not signed yet. If Mozilla accepted the upload, download the signed file from" >&2
    echo "https://addons.mozilla.org/developers/addons when it is ready, then run:" >&2
    echo "  npm run extension:sign -- <file.xpi>" >&2
    exit 1
  }
  mv -- "$work"/signed/*.xpi "$file"
fi

unzip -Z1 "$file" | grep -qx "META-INF/mozilla.rsa" || { echo "$name has no Mozilla signature." >&2; exit 1; }
unzip -p "$file" manifest.json | VERSION="$version" ID="$id" node -e '
  const m = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const { VERSION, ID } = process.env;
  if (m.version !== VERSION || m.browser_specific_settings.gecko.id !== ID) {
    console.error(`This file is ${m.browser_specific_settings.gecko.id} ${m.version}, not ${ID} ${VERSION}.`);
    process.exit(1);
  }'
mv -- "$file" "$out/$name"
jq -n --arg id "$id" --arg v "$version" --arg url "$repo/releases/download/v$version/$name" \
  --arg hash "sha256:$(sha256sum "$out/$name" | cut -d' ' -f1)" \
  '{addons: {($id): {updates: [{version: $v, update_link: $url, update_hash: $hash,
    applications: {gecko: {strict_min_version: "140.0"}}}]}}}' > "$out/firefox-updates.json"
echo "Signed: $out/$name and $out/firefox-updates.json"

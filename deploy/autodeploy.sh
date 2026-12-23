#!/bin/sh
# Sets up automatic deployment on this host, or turns it off.
# Usage: autodeploy.sh install OWNER/REPO   safe to run again
#        autodeploy.sh disable
# Run it as the Folio user, with sudo rights and a signed-in GitHub CLI.
set -eu
cd "$(dirname "$0")"
etc=/etc/folio-deploy
port=10000 # The port already open to the internet through Tailscale Funnel.
path=/hooks/folio-github
host=$(tailscale status --json | node -p 'JSON.parse(fs.readFileSync(0)).Self.DNSName.replace(/\.$/, "")')
url="https://$host:$port$path"

hook_id() {
  gh api "repos/$1/hooks" --paginate --jq ".[] | select(.config.url == \"$url\") | .id"
}

case "${1-}" in
install)
  repo=$(gh api "repos/${2:?Usage: autodeploy.sh install OWNER/REPO}" --jq .full_name)
  id=$(gh api "repos/$repo" --jq .id)
  gh api "repos/$repo/branches/main" --silent

  sudo install -d -m 755 "$etc"
  if ! sudo test -s "$etc/webhook.secret"; then
    openssl rand -hex 32 | sudo sh -c "umask 077; cat > $etc/webhook.secret"
  fi
  if ! sudo test -s "$etc/deploy_key"; then
    sudo ssh-keygen -q -t ed25519 -N '' -C folio-deploy -f "$etc/deploy_key"
  fi
  gh api meta --jq '.ssh_keys[] | "github.com " + .' | sudo tee "$etc/known_hosts" >/dev/null
  printf 'FOLIO_REPO=%s\nFOLIO_REPO_ID=%s\nFOLIO_REMOTE=git@github.com:%s.git\n' "$repo" "$id" "$repo" |
    sudo tee "$etc/config" >/dev/null

  # Read-only, and valid for this repository alone.
  key=$(sudo cat "$etc/deploy_key.pub" | cut -d ' ' -f 1,2)
  if ! gh api "repos/$repo/keys" --paginate --jq '.[].key' | grep -qxF "$key"; then
    gh api "repos/$repo/keys" -f title="Folio on $(hostname)" -f key="$key" -F read_only=true --silent
  fi

  # Copies owned by root, so a push cannot change them.
  sudo install -m 644 webhook.mjs /usr/local/libexec/folio-webhook.mjs
  sudo install -m 644 autodeploy.mjs /usr/local/libexec/folio-deploy.mjs
  sudo install -m 644 folio-webhook.service folio-deploy.service folio-deploy.path /etc/systemd/system/
  sudo install -m 644 folio-deploy.rules /etc/polkit-1/rules.d/50-folio-deploy.rules
  sudo systemctl daemon-reload
  sudo systemctl enable folio-deploy.path folio-webhook.service
  sudo systemctl restart folio-deploy.path folio-webhook.service
  sudo tailscale funnel --bg --yes --https="$port" --set-path "$path" http://127.0.0.1:3458

  hook=$(hook_id "$repo")
  endpoint="repos/$repo/hooks${hook:+/$hook}"
  # Through standard input, so the secret never shows up in the process list.
  printf '{"active":true,"events":["push"],"config":{"url":"%s","content_type":"json","insecure_ssl":"0","secret":"%s"}}' \
    "$url" "$(sudo cat "$etc/webhook.secret")" |
    gh api "$endpoint" --method "$([ -n "$hook" ] && echo PATCH || echo POST)" --input - --silent
  gh api "repos/$repo/hooks/$(hook_id "$repo")/pings" --method POST --silent
  echo "Pushes to main of $repo now deploy Folio. Check the ping with: journalctl -u folio-webhook"
  ;;
disable)
  sudo systemctl disable --now folio-webhook.service folio-deploy.path
  sudo tailscale funnel --yes --https="$port" --set-path "$path" off || true
  repo=$(sed -n 's/^FOLIO_REPO=//p' "$etc/config")
  hook=$(hook_id "$repo")
  [ -z "$hook" ] || gh api "repos/$repo/hooks/$hook" --method PATCH -F active=false --silent
  echo 'Automatic deployment is off. Folio keeps running.'
  ;;
*)
  sed -n '2,5s/^# //p' "$0"
  exit 1
  ;;
esac

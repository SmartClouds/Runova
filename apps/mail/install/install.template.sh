#!/bin/sh
# Installs Runova Mail on a Linux server:
#
#   curl -fsSL https://runovahq.com/mail/install.sh | sudo sh
#
# It can be run again at any time: it repairs or updates what is there and keeps every secret.
#
#   --yes            ask nothing, and install Docker when it is missing
#   --port <number>  the port on this server itself (880), which only this server can reach
#   --key <key>      connect it to a Runova account, so the mail app can show notifications. Make the
#                    key at runovahq.com/account/mail-servers
#   --update         only for a server that has it already
#
# Made from apps/mail/install in the Runova repository by scripts/mail-install.mjs.
set -eu

VERSION='@VERSION@'
MAIL_IMAGE=${RUNOVA_MAIL_IMAGE:-"ghcr.io/smartclouds/runova-mail:$VERSION"}
GARAGE_IMAGE=${RUNOVA_GARAGE_IMAGE:-'@GARAGE_IMAGE@'}
DIR=${RUNOVA_MAIL_DIR:-/opt/runova-mail}
COMMAND=/usr/local/bin/runova-mail
PORT=
KEY=
YES=
ONLY_UPDATE=

say() { printf '%s\n' "$*"; }
step() { printf '\n> %s\n' "$*"; }
fail() {
  printf '\nRunova Mail was not installed. %s\n' "$*" >&2
  exit 1
}

compose() { docker compose --project-directory "$DIR" --file "$DIR/compose.yaml" --env-file "$DIR/.env" "$@"; }

# As many random bytes in hex as asked.
random_hex() { od -An -tx1 -N "$1" /dev/urandom | tr -d ' \n'; }

# Four groups of four, without letters that are easily mixed up.
random_code() {
  code=$(LC_ALL=C tr -dc 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' </dev/urandom 2>/dev/null | head -c 16)
  printf '%s' "$code" | sed 's/..../&-/g; s/-$//'
}

setting() {
  [ -f "$DIR/.env" ] || return 0
  sed -n "s/^$1=//p" "$DIR/.env" | tr -d '"'
}

# The answer comes from the terminal, as standard input is this script.
agreed() {
  [ -z "$YES" ] || return 0
  { : </dev/tty; } 2>/dev/null || return 1
  printf '%s [Y/n] ' "$1" >/dev/tty
  IFS= read -r answer </dev/tty || return 1
  case $answer in '' | y | Y | yes | Yes) return 0 ;; *) return 1 ;; esac
}

read_options() {
  while [ $# -gt 0 ]; do
    case $1 in
      --yes | -y) YES=1 ;;
      --update) ONLY_UPDATE=1 ;;
      --port)
        [ $# -ge 2 ] || fail '--port needs a number.'
        PORT=$2
        shift
        ;;
      --key)
        [ $# -ge 2 ] || fail '--key needs a key from runovahq.com/account/mail-servers.'
        KEY=$2
        shift
        ;;
      *) fail "There is no option $1." ;;
    esac
    shift
  done
  case $PORT in
    *[!0-9]*) fail '--port needs a number.' ;;
    '') ;;
    # Anybody on the server can listen on a higher one, and be taken for the mail server.
    *) [ "$PORT" -ge 1 ] && [ "$PORT" -le 1023 ] || fail '--port needs a number from 1 to 1023.' ;;
  esac
}

check_server() {
  [ "$(uname -s)" = Linux ] || fail 'It runs on Linux servers.'
  [ "$(id -u)" = 0 ] || fail 'Run it as root, for example with "| sudo sh".'
  case $(uname -m) in
    x86_64 | amd64 | aarch64 | arm64) ;;
    *) fail "There is no version for this processor ($(uname -m))." ;;
  esac
  [ -z "$ONLY_UPDATE" ] || [ -f "$DIR/.env" ] || fail "There is none in $DIR to update."
  # Runova installs the same app through its App Store, and the two would fight over the port.
  if [ ! -f "$DIR/.env" ] && command -v docker >/dev/null 2>&1 &&
    [ -n "$(docker volume ls --quiet --filter name='^runova-mail_' 2>/dev/null)" ]; then
    fail 'This server has Docker volumes named runova-mail_ already, from Runova or from an install that was removed without its keys. See "docker volume ls".'
  fi
  free=$(df -Pk /var | awk 'NR == 2 { print $4 }')
  [ "${free:-9999999}" -ge 2097152 ] || fail 'It needs 2 GB of free space in /var.'
}

# For what comes from the network, which often fails once on a server that is minutes old.
again() {
  for pause in 5 20 0; do
    "$@" && return
    [ "$pause" = 0 ] && return 1
    echo "That did not work. Trying again in $pause seconds."
    sleep "$pause"
  done
}

# Rocky Linux and its relatives are not known to Docker's own script.
install_docker() {
  family=$(. /etc/os-release && printf '%s %s' "${ID:-}" "${ID_LIKE:-}")
  case " $family " in
    *' rhel '* | *' centos '* | *' fedora '*)
      case " $family " in ' fedora '*) repository=fedora ;; *) repository=centos ;; esac
      dnf install -y -q dnf-plugins-core &&
        dnf config-manager --add-repo "https://download.docker.com/linux/$repository/docker-ce.repo" &&
        dnf install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin
      ;;
    *)
      script=$(mktemp)
      curl -fsSL https://get.docker.com --output "$script" && sh "$script" >/dev/null
      result=$?
      rm -f "$script"
      return "$result"
      ;;
  esac
}

check_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    agreed 'It needs Docker, which is not on this server. Install it from docker.com?' ||
      fail 'It needs Docker. Install it, or run this again with "| sudo sh -s -- --yes".'
    step 'Installing Docker'
    again install_docker || fail 'Docker could not be installed. Run this again to go on.'
    systemctl enable --now docker
  fi
  docker info >/dev/null 2>&1 || fail 'Docker does not answer. Start it with "systemctl start docker".'
  found=$(docker compose version --short 2>/dev/null | tr -d v) || found=
  # The configuration inside the Compose file needs 2.24.4.
  printf '%s\n' "${found:-0}" | awk -F. '{ exit !($1 > 2 || ($1 == 2 && ($2 > 24 || ($2 == 24 && $3 + 0 >= 4)))) }' ||
    fail "It needs Docker Compose 2.24.4 or newer. This server has ${found:-none}."
}

write_files() {
  mkdir -p "$DIR"
  chmod 700 "$DIR"
  # Every secret that is there stays: they open the mail that is stored already.
  code=$(setting MAIL_SETUP_CODE)
  secret=$(setting GARAGE_SECRET_KEY)
  rpc=$(setting GARAGE_RPC_SECRET)
  port=${PORT:-$(setting MAIL_PORT)}
  (
    umask 077
    cat >"$DIR/.env.new" <<SETTINGS
# The keys of this mail server. Without them the stored mail cannot be opened.
MAIL_IMAGE="$MAIL_IMAGE"
GARAGE_IMAGE="$GARAGE_IMAGE"
MAIL_PORT="${port:-880}"
MAIL_SETUP_CODE="${code:-$(random_code)}"
GARAGE_SECRET_KEY="${secret:-$(random_hex 32)}"
GARAGE_RPC_SECRET="${rpc:-$(random_hex 32)}"
SETTINGS
    cat >"$DIR/compose.yaml.new" <<'RUNOVA_MAIL_COMPOSE'
@COMPOSE@
RUNOVA_MAIL_COMPOSE
  )
  mv "$DIR/.env.new" "$DIR/.env"
  mv "$DIR/compose.yaml.new" "$DIR/compose.yaml"
  cat >"$COMMAND.new" <<'RUNOVA_MAIL_COMMAND'
@COMMAND@
RUNOVA_MAIL_COMMAND
  chmod 755 "$COMMAND.new"
  mv "$COMMAND.new" "$COMMAND"
}

install_new() {
  step "Getting Runova Mail $VERSION"
  write_files
  again compose pull --quiet || fail 'Could not get the images. Run this again to go on.'
  step 'Starting it'
  "$COMMAND" start || fail 'Run this again to try once more.'
  step 'Runova Mail runs'
  say ''
  "$COMMAND" setup
  say ''
  say 'On a new server, open the address and enter the code. The address is a temporary one'
  say 'of Cloudflare until you choose your own there. "sudo runova-mail help" lists the rest.'
}

update_old() {
  before=$(setting MAIL_IMAGE)
  step "Updating to Runova Mail $VERSION"
  backup=
  if [ -n "$(compose ps --quiet --status running mail)" ]; then
    backup=$(compose exec --no-TTY mail dotnet runova-mail.dll backup) || fail 'The backup before the update failed, so nothing was changed.'
    say "Backup: $backup"
  fi
  rm -rf "$DIR/previous"
  mkdir "$DIR/previous"
  cp -p "$DIR/.env" "$DIR/compose.yaml" "$COMMAND" "$DIR/previous/"
  write_files
  if again compose pull --quiet && "$COMMAND" start; then
    say "Runova Mail $VERSION runs."
    if [ "$before" != "$MAIL_IMAGE" ]; then docker image rm "$before" >/dev/null 2>&1 || true; fi
    return
  fi

  say ''
  say 'The new version does not start. Going back.' >&2
  cp -p "$DIR/previous/.env" "$DIR/previous/compose.yaml" "$DIR/"
  cp -p "$DIR/previous/runova-mail" "$COMMAND"
  if ! "$COMMAND" start; then
    # The new version changed the database before it failed, and the old one cannot read it.
    [ -n "$backup" ] || fail 'The old version does not start either. "runova-mail backups" lists what can be restored.'
    "$COMMAND" restore "$backup" || fail 'The old version does not start either. See "runova-mail logs".'
  fi
  say "Runova Mail is back at the version before." >&2
  exit 1
}

# The mail works without it, so a key that is too old does not stop anything.
connect() {
  [ -n "$KEY" ] || return 0
  step 'Connecting it to your Runova account'
  "$COMMAND" connect "$KEY" || say 'So the mail app shows no notifications yet. Try "sudo runova-mail connect <key>" with a new key.'
}

main() {
  read_options "$@"
  check_server
  check_docker
  if [ -n "$(setting MAIL_SETUP_CODE)" ] && [ -n "$(compose ps --all --quiet mail 2>/dev/null)" ]; then
    update_old
  else
    install_new
  fi
  connect
}

# Only now, so half a download does nothing.
main "$@"
# end of the Runova Mail installer

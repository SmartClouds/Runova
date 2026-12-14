#!/bin/sh
# The runova-mail command of a server that install.sh set up. It drives Docker Compose, and the
# commands of the mail server itself run inside its container.
set -eu

DIR=${RUNOVA_MAIL_DIR:-/opt/runova-mail}
SITE=${RUNOVA_MAIL_SITE:-https://runovahq.com}

say() { printf '%s\n' "$*"; }
fail() {
  printf 'runova-mail: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'USAGE'
Runova Mail

  runova-mail status                   is it running, which version, and its address
  runova-mail setup                    the address and the code for the first owner
  runova-mail logs                     what the server says, until Ctrl+C
  runova-mail start | stop | restart
  runova-mail update                   install the newest version, after a backup
  runova-mail backup                   make a backup of the database and the keys
  runova-mail backups                  list the backups on this server
  runova-mail restore <name or file>   put a backup in the place of what is there
  runova-mail recovery-key             print the key that opens the backups
  runova-mail reset-password <email>   set a new password, read from standard input
  runova-mail connect <key>            connect it to a Runova account, for notifications on
                                       phones. The key is from runovahq.com/account/mail-servers
  runova-mail version
  runova-mail remove [--with-data]     stop and remove it, with all mail when you say so
USAGE
}

compose() { docker compose --project-directory "$DIR" --file "$DIR/compose.yaml" --env-file "$DIR/.env" "$@"; }
# In the container that runs.
server() { compose exec --no-TTY mail dotnet runova-mail.dll "$@"; }
# In one of its own, for when the server does not start.
aside() { compose run --rm --no-deps --no-TTY "$@"; }
setting() { sed -n "s/^$1=//p" "$DIR/.env" | tr -d '"'; }
is_running() { [ -n "$(compose ps --quiet --status running mail 2>/dev/null)" ]; }
# Starts what the files say and waits until it answers. A server that keeps falling over is given up
# after three times, where "docker compose up --wait" would sit there for minutes.
up() {
  compose up --detach "$@" || return 1
  container=$(compose ps --all --quiet mail)
  before=$(docker inspect --format '{{.RestartCount}}' "$container")
  tries=0
  while [ "$tries" -lt 300 ]; do
    state=$(docker inspect --format '{{.State.Health.Status}} {{.RestartCount}}' "$container") || return 1
    case $state in
      'healthy '*) return 0 ;;
      'unhealthy '*) break ;;
    esac
    [ "$((${state##* } - before))" -lt 3 ] || break
    tries=$((tries + 1))
    sleep 2
  done
  compose logs --tail 30 mail >&2 || true
  return 1
}
need_running() { is_running || fail 'The server is not running. Start it with "runova-mail start", or see "runova-mail logs".'; }

# It takes a moment until Cloudflare has given one out.
address() {
  tries=0
  until found=$(server address 2>/dev/null); do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || return 1
    sleep 2
  done
  say "$found"
}

has_owner() { curl -s --max-time 20 "http://127.0.0.1:$(setting MAIL_PORT)/api/v1/health" | grep -q '"setupRequired":false'; }

show_setup() {
  if found=$(address); then
    say "  Address:     $found"
  else
    say "  Address:     http://127.0.0.1:$(setting MAIL_PORT) on this server."
    say '               Cloudflare gave it no temporary address. Reach it through SSH:'
    say "               ssh -L 8480:127.0.0.1:$(setting MAIL_PORT) <this server>, then open http://127.0.0.1:8480"
  fi
  if has_owner; then
    say '  It is set up already. Sign in there.'
  else
    say "  Setup code:  $(setting MAIL_SETUP_CODE)"
  fi
}

restore() {
  [ $# -eq 1 ] || fail 'Name one backup. "runova-mail backups" lists them.'
  if [ -f "$1" ]; then
    # The server runs as another user and sees nothing of this one's folders. What it gets is sealed.
    folder=$(mktemp -d)
    trap 'rm -rf "$folder"' EXIT
    cp "$1" "$folder/backup.rmb"
    chmod 755 "$folder"
    chmod 644 "$folder/backup.rmb"
    say 'Enter the recovery key of the server it is from. An empty line takes the key of this one.' >&2
    IFS= read -r key || key=
    printf '%s\n' "$key" | aside --volume "$folder:/from:ro" mail restore /from/backup.rmb
  else
    aside mail restore "$1" </dev/null
  fi
  up --force-recreate mail || fail 'It does not start with that backup. What was there before is in the folder before-restore- of its volume.'
}

update() {
  work=$(mktemp)
  trap 'rm -f "$work"' EXIT
  curl --fail --silent --show-error --location --proto '=https' "$SITE/mail/install.sh" --output "$work" ||
    fail "Could not get the installer from $SITE."
  # A page of an error or half a file must not be run.
  [ "$(tail -n 1 "$work")" = '# end of the Runova Mail installer' ] || fail "What $SITE sent is not the installer."
  sh "$work" "$@"
}

remove() {
  with_data=
  [ "${1:-}" != --with-data ] || with_data=1
  if [ -n "$with_data" ]; then
    if [ "${2:-}" != --yes ]; then
      printf 'This deletes every message and every backup on this server. Type DELETE to go on: ' >&2
      IFS= read -r answer || answer=
      [ "$answer" = DELETE ] || fail 'Nothing was removed.'
    fi
    compose down --volumes
    rm -rf "$DIR"
  else
    compose down
    say "The mail is still here, in the Docker volumes runova-mail_mail and runova-mail_garage, and its keys in $DIR/.env."
    say 'Run the installer again to bring it back, or "docker volume rm" to delete it.'
  fi
  rm -f /usr/local/bin/runova-mail
}

[ "$(id -u)" = 0 ] || fail 'Run this with sudo.'
[ -f "$DIR/compose.yaml" ] || fail "Runova Mail is not installed in $DIR."

command=${1:-}
[ $# -eq 0 ] || shift
case $command in
  status)
    compose ps
    if is_running; then
      say "Version $(server version)"
      address || true
    fi
    ;;
  setup) need_running && show_setup ;;
  logs) compose logs --follow --tail 200 mail ;;
  start) up || fail 'It does not start. What it said is above.' ;;
  stop) compose stop ;;
  restart) up --force-recreate || fail 'It does not start. What it said is above.' ;;
  update) update "$@" ;;
  restore) restore "$@" ;;
  remove) remove "$@" ;;
  backup | backups | connect | recovery-key | reset-password | version)
    need_running
    server "$command" "$@"
    ;;
  help | --help | -h) usage ;;
  *)
    usage >&2
    exit 2
    ;;
esac

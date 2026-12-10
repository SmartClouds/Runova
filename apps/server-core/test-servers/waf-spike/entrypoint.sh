# T041 spike: wires nginx.conf so measure.sh can swap the whole setup per scenario.
#   wire  (at build time) worker_processes becomes an include of /spike/conf/main.conf, where a
#         scenario puts worker_processes and, for a WAF, load_module; the harness's release
#         http.conf includes /spike/conf/http.conf, where a scenario puts its sites.
#   run   starts nginx in the foreground.
set -eu
case "$1" in
  wire)
    sed -i 's|^worker_processes .*|include /spike/conf/main.conf;|' /etc/nginx/nginx.conf
    grep -q '^include /spike/conf/main.conf;' /etc/nginx/nginx.conf
    echo 'include /spike/conf/http.conf;' > /etc/nginx/runova/releases/0/http.conf
    mkdir -p /spike/conf
    echo 'worker_processes 1;' > /spike/conf/main.conf
    : > /spike/conf/http.conf
    nginx -t
    ;;
  run)
    exec nginx -g 'daemon off;'
    ;;
  *)
    echo "usage: entrypoint.sh wire|run" >&2
    exit 2
    ;;
esac

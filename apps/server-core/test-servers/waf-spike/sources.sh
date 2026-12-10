# T041 spike: download helpers shared by the build stages. Every download is pinned by sha256.
# The nginx source must be the exact version of the nginx.org package in the image, or the
# dynamic module will not load.

NGINX_SHA256_1_30_9=ac9d2bdee6da1f98e12eedf25775048dab2ca2253a4979f54f0402eaaf414039

fetch() {
  url=$1 sum=$2 out=$3
  curl -fsSL --retry 5 --retry-all-errors -o "$out" "$url"
  echo "$sum  $out" | sha256sum -c -
}

nginx_source() {
  version="$(nginx -v 2>&1 | sed -n 's|.*nginx/\([0-9.]*\).*|\1|p')"
  sum="$(eval echo "\$NGINX_SHA256_$(echo "$version" | tr . _)")"
  if [ -z "$sum" ]; then
    echo "No pinned sha256 for nginx $version; add NGINX_SHA256_$(echo "$version" | tr . _) to sources.sh" >&2
    return 1
  fi
  fetch "https://nginx.org/download/nginx-${version}.tar.gz" "$sum" /tmp/nginx.tar.gz
  mkdir -p /tmp/nginx
  tar -xzf /tmp/nginx.tar.gz -C /tmp/nginx --strip-components=1
}

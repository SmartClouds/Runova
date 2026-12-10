# T041 spike: builds libcoraza (Go, c-shared) and the coraza-nginx connector as a dynamic module
# for the nginx.org nginx in the image. Run from a build stage that has a C toolchain, autotools
# and the nginx source helpers. libcoraza's own "make install" also runs its race-enabled test
# suite, so the library is built with "make all" and copied by hand.
# Go itself comes from the official golang image (see the Dockerfiles): dl.google.com answered
# 404 for the go1.27.5 archive go.dev lists, on 2026-12-10.
set -eu
LIBCORAZA_VERSION=1.8.1
LIBCORAZA_SHA256=2dd29dfeaff7d22452ef395fc47ec347305e4796b78b1c669a35ef5545014094
CONNECTOR_VERSION=0.23.0
CONNECTOR_SHA256=441179127a8d8b106f591a8f310569802889b4b3e591f789bbe2ff135fd609b7

. /spike/sources.sh

export PATH="/usr/local/go/bin:$PATH" GOTOOLCHAIN=local
GO_VERSION="$(go version | sed -n 's|.*go\([0-9.]*\) .*|\1|p')"

fetch "https://github.com/corazawaf/libcoraza/archive/refs/tags/v${LIBCORAZA_VERSION}.tar.gz" "$LIBCORAZA_SHA256" /tmp/libcoraza.tar.gz
mkdir -p /tmp/libcoraza
tar -xzf /tmp/libcoraza.tar.gz -C /tmp/libcoraza --strip-components=1
cd /tmp/libcoraza
./build.sh
./configure --prefix=/usr/local
make all
mkdir -p /out/lib /usr/local/include/coraza
cp libcoraza.so /out/lib/
cp libcoraza.so /usr/local/lib/
cp coraza/coraza.h /usr/local/include/coraza/coraza.h

fetch "https://github.com/corazawaf/coraza-nginx/archive/refs/tags/v${CONNECTOR_VERSION}.tar.gz" "$CONNECTOR_SHA256" /tmp/connector.tar.gz
mkdir -p /tmp/connector
tar -xzf /tmp/connector.tar.gz -C /tmp/connector --strip-components=1

nginx_source
cd /tmp/nginx
./configure --with-compat --add-dynamic-module=/tmp/connector \
  --with-cc-opt="-I/usr/local/include -Wno-unused-function" --with-ld-opt="-L/usr/local/lib"
make modules
cp objs/ngx_http_coraza_module.so /out/
echo "libcoraza ${LIBCORAZA_VERSION} (coraza $(sed -n 's|.*corazawaf/coraza/v3 \(v[0-9.]*\).*|\1|p' /tmp/libcoraza/go.mod), Go ${GO_VERSION})" > /out/versions.txt
echo "coraza-nginx ${CONNECTOR_VERSION}" >> /out/versions.txt

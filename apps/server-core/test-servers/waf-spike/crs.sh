# T041 spike: the OWASP Core Rule Set, pinned by tag and sha256, unpacked to /etc/nginx/waf/crs
# with the example setup file copied the way CRS's install guide says.
set -eu
CRS_VERSION=4.31.0
CRS_SHA256=ee97340420db67e0c090240dd1ece46a1e0636e959c0d4747491c971538da886
curl -fsSL --retry 5 --retry-all-errors -o /tmp/crs.tar.gz "https://github.com/coreruleset/coreruleset/archive/refs/tags/v${CRS_VERSION}.tar.gz"
echo "$CRS_SHA256  /tmp/crs.tar.gz" | sha256sum -c -
mkdir -p /etc/nginx/waf/crs
tar -xzf /tmp/crs.tar.gz -C /etc/nginx/waf/crs --strip-components=1
rm /tmp/crs.tar.gz
cp /etc/nginx/waf/crs/crs-setup.conf.example /etc/nginx/waf/crs/crs-setup.conf
mkdir -p /spike
echo "CRS ${CRS_VERSION}" >> /spike/crs-version.txt

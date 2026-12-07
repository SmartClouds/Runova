# The Debian 13 test server with ufw installed (off, as on a fresh server), for the firewall system
# tests. Built on top of the base image (the test helper builds that first). Run it privileged: ufw
# needs the kernel's netfilter. Never shipped.
FROM runova-test-server:debian-13
RUN apt-get update \
 && apt-get install -y --no-install-recommends ufw iptables nftables iproute2 \
 && rm -rf /var/lib/apt/lists/* \
 && sed -ri 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw

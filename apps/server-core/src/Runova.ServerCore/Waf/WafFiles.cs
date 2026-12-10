using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Waf;

/// <summary>
/// The firewall's files outside the releases (T041, D026), under
/// <see cref="NginxLayout.FirewallDirectory"/>: the module line nginx.conf includes first, the
/// engine settings, the shared rules file that loads the Core Rule Set once at the http level, and
/// the script that builds the module for nginx.org's nginx.
/// </summary>
internal static class WafFiles
{
    public const string Header = "# Written by Runova (the firewall for requests); installing it again rewrites this file.\n";

    public const string ModuleFileName = "ngx_http_modsecurity_module.so";

    public static string EngineFile(NginxLayout layout) => layout.FirewallDirectory + "/engine.conf";

    public static string VersionFile(NginxLayout layout) => layout.FirewallDirectory + "/version";

    public static string RuleSetDirectory(NginxLayout layout) => layout.FirewallDirectory + "/crs";

    /// <summary>The module nginx.org's nginx loads, or (for a distribution's nginx, whose package loads its own) nothing.</summary>
    public static string ModuleConf(string? modulePath) => modulePath is null
        ? Header + "# The distribution's nginx loads its ModSecurity module itself (modules-enabled), so nothing goes here.\n"
        : Header + $"load_module {modulePath};\n";

    /// <summary>
    /// ModSecurity's recommended engine settings, as the spike ran them, but with bodies over the
    /// limits checked as far as they go rather than refused, so uploads and big JSON bodies still
    /// work in Block. The audit log keeps only requests that tripped a rule, as JSON, one a line.
    /// </summary>
    public const string Engine = Header + """
        SecRequestBodyAccess On
        SecRule REQUEST_HEADERS:Content-Type "^(?:application(?:/soap\+|/)|text/)xml" "id:200000,phase:1,t:none,t:lowercase,pass,nolog,ctl:requestBodyProcessor=XML"
        SecRule REQUEST_HEADERS:Content-Type "^application/json" "id:200001,phase:1,t:none,t:lowercase,pass,nolog,ctl:requestBodyProcessor=JSON"
        SecRequestBodyLimit 13107200
        SecRequestBodyNoFilesLimit 131072
        SecRequestBodyLimitAction ProcessPartial
        SecRequestBodyJsonDepthLimit 512
        SecArgumentsLimit 1000
        SecRule REQBODY_ERROR "!@eq 0" "id:200002,phase:2,t:none,log,deny,status:400,msg:'Failed to parse request body.',logdata:'%{reqbody_error_msg}',severity:2"
        SecResponseBodyAccess Off
        SecTmpDir /tmp/
        SecDataDir /tmp/
        SecAuditEngine RelevantOnly
        SecAuditLogRelevantStatus "^(?:5|4(?!04))"
        SecAuditLogParts ABHZ
        SecAuditLogType Serial
        SecAuditLogFormat JSON
        SecArgumentSeparator &
        SecCookieFormat 0
        SecStatusEngine Off

        """;

    /// <summary>Loaded once at the http level: every site shares the rules, and each sets its own mode on top.</summary>
    public static string Rules(NginxLayout layout)
    {
        ArgumentNullException.ThrowIfNull(layout);
        var crs = RuleSetDirectory(layout);
        return Header + $"""
            Include {EngineFile(layout)}
            SecRuleEngine DetectionOnly
            SecAuditLog {layout.FirewallAuditLog}
            Include {crs}/crs-setup.conf
            Include {crs}/rules/*.conf

            """;
    }

    /// <summary>
    /// Builds the ModSecurity connector for nginx.org's nginx from nginx.org's signed source
    /// package (apt checks it against the keyring, rpm -K against the key), in a throwaway
    /// container or on the server. Its settings come from build.env next to it. On the server
    /// (REMOVE_BUILD_PACKAGES=1) the packages it installed are removed again when it ends.
    /// </summary>
    public const string BuildScript = """
        #!/bin/sh
        # Written by Runova (T041): builds the ModSecurity connector for nginx.org's nginx.
        set -eu
        WORK=$(cd "$(dirname "$0")" && pwd)
        set -a
        . "$WORK/build.env"
        set +a
        SRC="$WORK/src"
        mkdir -p "$SRC"

        installed() {
          if [ "$FAMILY" = debian ]; then
            dpkg-query -W -f '${Status} ${Package}\n' | awk '$3 == "installed" { print $4 }' | sort
          else
            # gpg-pubkey is the imported key, not a package that can be removed.
            rpm -qa --qf '%{NAME}\n' | grep -v '^gpg-pubkey$' | sort
          fi
        }

        if [ "$REMOVE_BUILD_PACKAGES" = 1 ]; then
          installed > "$WORK/packages-before"
        fi

        cleanup() {
          status=$?
          if [ "$REMOVE_BUILD_PACKAGES" = 1 ]; then
            installed > "$WORK/packages-after"
            added=$(comm -13 "$WORK/packages-before" "$WORK/packages-after" | tr '\n' ' ')
            if [ -n "$added" ]; then
              echo "Removing the build packages again: $added"
              if [ "$FAMILY" = debian ]; then
                # shellcheck disable=SC2086
                DEBIAN_FRONTEND=noninteractive apt-get -q -y -o DPkg::Lock::Timeout=300 purge $added || true
              else
                # shellcheck disable=SC2086
                dnf -y remove $added || true
              fi
            fi
          fi
          exit "$status"
        }
        trap cleanup EXIT

        if [ "$FAMILY" = debian ]; then
          export DEBIAN_FRONTEND=noninteractive
          apt-get -q -y -o DPkg::Lock::Timeout=300 update
          apt-get -q -y -o DPkg::Lock::Timeout=300 install --no-install-recommends \
            build-essential ca-certificates curl libmodsecurity-dev libpcre2-dev libssl-dev zlib1g-dev
          # nginx.org's source index, kept apart from the system's lists.
          mkdir -p "$WORK/apt/lists/partial" "$WORK/apt/cache/archives/partial" "$WORK/apt/parts"
          echo "deb-src [signed-by=$WORK/nginx-archive-keyring.gpg] https://nginx.org/packages/$DIST $CODENAME nginx" > "$WORK/apt/nginx-src.list"
          set -- -o "Dir::Etc::SourceList=$WORK/apt/nginx-src.list" -o "Dir::Etc::SourceParts=$WORK/apt/parts" \
            -o "Dir::State::Lists=$WORK/apt/lists" -o "Dir::Cache=$WORK/apt/cache"
          apt-get -q -y "$@" update
          version=$(apt-cache "$@" showsrc nginx | awk -v want="$NGINX_VERSION-" '$1 == "Version:" && index($2, want) == 1 { print $2; exit }')
          if [ -z "$version" ]; then
            echo "nginx.org has no source package for nginx $NGINX_VERSION." >&2
            exit 1
          fi
          cd "$SRC"
          apt-get -q -y "$@" source --download-only "nginx=$version"
          tar -xzf "nginx_$NGINX_VERSION.orig.tar.gz"
        else
          dnf -y install epel-release dnf-plugins-core
          # --nobest: a mirror whose AppStream is ahead of its BaseOS offers devel packages whose
          # libraries it lacks yet. curl only when there is none: images and minimal installs
          # carry curl-minimal, which conflicts with the curl package.
          dnf -y --nobest --enablerepo=crb --setopt=install_weak_deps=False install \
            gcc make libmodsecurity-devel pcre2-devel openssl-devel zlib-devel cpio
          command -v curl >/dev/null 2>&1 || dnf -y install curl
          rpm --import "$WORK/nginx_signing.key"
          cd "$SRC"
          dnf -y --disablerepo='*' \
            --repofrompath="runova-nginx-source,https://nginx.org/packages/centos/$MAJOR/SRPMS/" \
            --setopt=runova-nginx-source.gpgcheck=1 --setopt="runova-nginx-source.gpgkey=file://$WORK/nginx_signing.key" \
            download --source "nginx-$NGINX_VERSION"
          package=$(ls nginx-"$NGINX_VERSION"-*.src.rpm | head -n 1)
          if ! rpm -K "$package" | grep -q 'signatures OK'; then
            echo "The nginx source package is not signed by nginx.org's key." >&2
            exit 1
          fi
          rpm2cpio "$package" | cpio -idm "nginx-$NGINX_VERSION.tar.gz"
          tar -xzf "nginx-$NGINX_VERSION.tar.gz"
        fi

        curl -fsSL --retry 5 --retry-all-errors -o "$SRC/connector.tar.gz" \
          "https://github.com/owasp-modsecurity/ModSecurity-nginx/releases/download/v$CONNECTOR_VERSION/ModSecurity-nginx-v$CONNECTOR_VERSION.tar.gz"
        echo "$CONNECTOR_SHA256  $SRC/connector.tar.gz" | sha256sum -c -
        mkdir -p "$SRC/connector"
        tar -xzf "$SRC/connector.tar.gz" -C "$SRC/connector" --strip-components=1
        cd "$SRC/nginx-$NGINX_VERSION"
        ./configure --with-compat --add-dynamic-module="$SRC/connector"
        make modules
        cp objs/ngx_http_modsecurity_module.so "$WORK/ngx_http_modsecurity_module.so"
        echo "Built the ModSecurity module for nginx $NGINX_VERSION."

        """;
}

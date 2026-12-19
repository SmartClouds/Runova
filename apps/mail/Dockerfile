# syntax=docker/dockerfile:1
# Runova Mail (docs/epics/158-mail-install.md). Built from the repository root, because the server
# shares two files with the server core:
#   docker build -f apps/mail/Dockerfile -t runova-mail .
# Nothing runs in the last stage, so an image for another processor needs no emulation.

# The web app (E160). It is the same for every processor.
FROM --platform=$BUILDPLATFORM node:26-slim AS web
WORKDIR /src
ENV CI=true
RUN npm install --global --no-audit --no-fund pnpm@12.29.0
# The panel draws with the desktop app's components, which find their packages in its folder. Nothing
# of those packages is run.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
COPY packages/mail-ui/package.json packages/mail-ui/
COPY apps/mail/web/package.json apps/mail/web/
COPY apps/desktop/package.json apps/desktop/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @runova/mail-web... --filter @runova/desktop
COPY tsconfig.base.json ./
COPY apps/desktop/ apps/desktop/
COPY packages/mail-ui/ packages/mail-ui/
COPY apps/mail/web/ apps/mail/web/
RUN pnpm --filter @runova/mail-web build

FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:11.0 AS build
ARG TARGETARCH
ARG VERSION=4.11.0
ARG SOURCE_REVISION=
WORKDIR /src/apps/mail/server

# Restore first, from the project and lock files only, so a code change keeps the restore layer.
COPY apps/mail/server/global.json apps/mail/server/nuget.config apps/mail/server/Directory.Build.props apps/mail/server/Directory.Packages.props ./
COPY apps/mail/server/src/Runova.Mail/Runova.Mail.csproj apps/mail/server/src/Runova.Mail/packages.lock.json src/Runova.Mail/
RUN dotnet restore src/Runova.Mail/Runova.Mail.csproj --locked-mode

COPY apps/server-core/src/Runova.ServerCore/Security/CommonPasswords/common-passwords.txt /src/apps/server-core/src/Runova.ServerCore/Security/CommonPasswords/
COPY apps/server-core/src/Runova.ServerCore/Security/Redactor.cs /src/apps/server-core/src/Runova.ServerCore/Security/
COPY apps/mail/worker/worker.mjs /src/apps/mail/worker/
COPY apps/mail/server/src/ src/
RUN dotnet publish src/Runova.Mail/Runova.Mail.csproj --no-restore --configuration Release --output /app \
      -p:UseAppHost=false -p:EnforceCodeStyleInBuild=false -p:RunAnalyzers=false -p:Version=${VERSION} -p:SourceRevisionId=${SOURCE_REVISION}
# SQLite comes for every system there is. Keep the one for this processor.
RUN case "$TARGETARCH" in amd64) keep=linux-x64 ;; arm64) keep=linux-arm64 ;; *) echo "No build for $TARGETARCH" >&2; exit 1 ;; esac \
    && test -d "/app/runtimes/$keep" \
    && find /app/runtimes -mindepth 1 -maxdepth 1 ! -name "$keep" -exec rm -r {} + \
    && mkdir -p /data

# Cloudflare's own program for the tunnel, from their image and checked by its digest.
FROM cloudflare/cloudflared:2026.12.0@sha256:cfe98613e211b393c5dd7dfd7adc4d302a16d87d7601b5f193edf343cc1e0254 AS cloudflared

FROM mcr.microsoft.com/dotnet/aspnet:11.0-resolute-chiseled AS runtime
WORKDIR /app
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
# Owned by the user the server runs as, so a new volume mounted there starts with that owner.
COPY --from=build --chown=1654:1654 /data /data
COPY --from=build /app ./
COPY --from=web /src/apps/mail/web/dist wwwroot
ENV Mail__DataDirectory=/data \
    Mail__Cloudflared=/usr/local/bin/cloudflared \
    DOTNET_EnableDiagnostics=0
USER 1654
VOLUME /data
EXPOSE 8480
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m --retries=3 CMD ["dotnet", "runova-mail.dll", "health"]
ENTRYPOINT ["dotnet", "runova-mail.dll"]

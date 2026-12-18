# syntax=docker/dockerfile:1
# The website API (docs/epics/41-website-api.md). Built with the SDK, run on the chiseled ASP.NET
# Core runtime: no shell, no package manager, no SDK, and a non-root user. Build from this folder:
#   docker build -t runova-website-api apps/website/api

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src
ARG VERSION=4.10.0
# The commit CD builds, which the healthcheck reports as its releaseId. Empty leaves it out.
ARG SOURCE_REVISION=

# Restore first, from the project and lock files only, so a code change keeps the restore layer.
COPY global.json nuget.config Directory.Build.props Directory.Packages.props .editorconfig ./
COPY src/Runova.Monitoring.Contracts/Runova.Monitoring.Contracts.csproj src/Runova.Monitoring.Contracts/packages.lock.json src/Runova.Monitoring.Contracts/
COPY src/Runova.Monitoring.Core/Runova.Monitoring.Core.csproj src/Runova.Monitoring.Core/packages.lock.json src/Runova.Monitoring.Core/
COPY src/Runova.Website.Core/Runova.Website.Core.csproj src/Runova.Website.Core/packages.lock.json src/Runova.Website.Core/
COPY src/Runova.Website.Data/Runova.Website.Data.csproj src/Runova.Website.Data/packages.lock.json src/Runova.Website.Data/
COPY src/Runova.Website.Api/Runova.Website.Api.csproj src/Runova.Website.Api/packages.lock.json src/Runova.Website.Api/
RUN dotnet restore src/Runova.Website.Api/Runova.Website.Api.csproj --locked-mode

# SYSTEM_PROTOC=1 compiles node.proto (the monitoring link's messages) with the distribution's protoc
# instead of the one Grpc.Tools bundles, whose linux_arm64 build crashed (exit code 139) in the arm64
# VM the Website CI job runs in (compose.test.yaml sets it there). Empty, as in CD, changes nothing.
ARG SYSTEM_PROTOC=
RUN if [ -n "$SYSTEM_PROTOC" ]; then \
      apt-get update -q && apt-get install -y -q --no-install-recommends protobuf-compiler \
      && rm -rf /var/lib/apt/lists/*; \
    fi

COPY src/ src/
RUN if [ -n "$SYSTEM_PROTOC" ]; then export PROTOBUF_PROTOC=/usr/bin/protoc; fi \
    && dotnet publish src/Runova.Website.Api/Runova.Website.Api.csproj --no-restore --configuration Release \
    --output /app -p:UseAppHost=false -p:Version=${VERSION} -p:SourceRevisionId=${SOURCE_REVISION}

# The media folder and the one with the files people put on boards, owned by the runtime image's app
# user (APP_UID, 1654), so a new volume mounted there starts with that owner. The chiseled image has
# no shell to make them in.
RUN mkdir -p /data/media /data/board-files

FROM mcr.microsoft.com/dotnet/aspnet:11.0-resolute-chiseled AS runtime
ARG VERSION=4.10.0
WORKDIR /app
COPY --from=build --chown=1654:1654 /data /var/lib/runova
COPY --from=build /app ./
ENV ASPNETCORE_HTTP_PORTS=8080 \
    Website__MediaPath=/var/lib/runova/media \
    Website__BoardFilesPath=/var/lib/runova/board-files \
    Sentry__Release=${VERSION}
USER 1654
EXPOSE 8080
ENTRYPOINT ["dotnet", "Runova.Website.Api.dll"]

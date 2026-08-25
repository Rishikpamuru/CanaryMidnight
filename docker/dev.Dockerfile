# Linux dev container for the parts of this repo that can't run on Windows
# directly: the Compact compiler (macOS/Linux only) and, by extension,
# `pnpm compile` / `pnpm test` / `pnpm build` for the whole workspace.
#
# This does NOT replace docker-compose.yml's proof-server service - that's a
# separate long-running container. This one is a one-shot/interactive shell:
# mount the repo, install deps, compile, run tests, exit.
FROM node:22-bookworm

# curl/ca-certificates for the Compact installer script; git because some
# pnpm-managed deps shell out to it during install.
RUN apt-get update && apt-get install -y --no-install-recommends \
      curl ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

# Compact toolchain - see contract/compile.mjs's INSTALL_HINT for the same
# command, kept here so the container is reproducible independent of a
# WSL/host install. The installer puts the binary at ~/.local/bin (NOT
# ~/.compact/bin, despite what some docs say) - confirmed against the
# installer's own "installing to /root/.local/bin" output.
RUN curl --proto '=https' --tlsv1.2 -LsSf \
      https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh
ENV PATH="/root/.local/bin:${PATH}"
RUN compact update

RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /workspace

# Keep the container alive for `docker compose exec dev <cmd>`; the repo is
# bind-mounted at runtime by docker-compose.yml, not copied in at build time,
# so edits on the Windows side are picked up immediately.
CMD ["sleep", "infinity"]

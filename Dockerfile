# Dockerfile — lets Glama (or any sandbox) build and introspect this MCP server.
# Builds straight from GitHub (works before/without an npm release) and runs the
# stdio entrypoint. `prepare` compiles TypeScript during install.
FROM node:20-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g github:pwasniowski/mcp-eu-sparql
ENTRYPOINT ["mcp-eu-sparql"]

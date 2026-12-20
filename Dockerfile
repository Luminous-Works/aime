# AIME in a container: the worker (wrangler dev, local mode) with its D1 database
# kept on a volume, so a self-hoster can run AIME on their own machine or server.
#
#   docker build -t aime .
#   docker run -d --name aime -p 8787:8787 -v aime-data:/app/.wrangler \
#     -e AIME_ADMIN_TOKEN=change-me aime
#
# Open http://localhost:8787 (sign in with any user name and that token).
# For real mail, set AIME_DOMAIN/AIME_OWNER and the Cloudflare credentials; see docs/SELF_HOST.md.
# A model on the host: AIME_LLM_URL=http://host.docker.internal:11434/v1/chat/completions
FROM node:22-bookworm-slim

WORKDIR /app
ENV CI=1

# Dependencies first, so code changes reuse this layer.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

ENV AIME_PORT=8787
EXPOSE 8787
VOLUME ["/app/.wrangler"]

# --local: D1 and the Durable Object run in the container, no Cloudflare account needed to start.
CMD ["npx", "wrangler", "dev", "--local", "--ip", "0.0.0.0", "--port", "8787"]

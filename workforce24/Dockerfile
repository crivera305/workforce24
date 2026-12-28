FROM node:22-bookworm-slim

WORKDIR /app

COPY --chown=node:node package.json server.mjs site-links.mjs index.html choose.html styles.css app.js chooser.js favicon.svg og-image.png robots.txt sitemap.xml install.sh ./
COPY --chown=node:node fonts ./fonts
COPY --chown=node:node test ./test

ENV HOST=0.0.0.0 \
    PORT=4100

EXPOSE 4100

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER node

CMD ["node", "server.mjs"]

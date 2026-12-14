FROM python:3.12-alpine3.21

WORKDIR /app

RUN adduser -D -u 1000 app \
    && apk add --no-cache wget

COPY bridge.py index.html app.js app.css ./
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

USER app
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8765/ || exit 1

ENTRYPOINT ["/docker-entrypoint.sh"]

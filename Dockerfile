# School-server image: builds the student app and the teacher console, then serves them from two
# FastAPI processes (compose runs one per service): student on :8000, teacher on :8001.

FROM node:22-slim AS web
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/web/package.json apps/web/
COPY apps/teacher/package.json apps/teacher/
RUN npm ci --ignore-scripts
COPY packages packages
# The landing page's caption demo bundles the sample lecture script.
COPY fixtures fixtures
COPY apps/web apps/web
COPY apps/teacher apps/teacher
RUN npm run build -w @saha/web -w @saha/teacher

FROM python:3.14-slim
# OCR for scanned pages and photos. Hindi is optional: --build-arg OCR_LANGS="eng hin".
ARG OCR_LANGS="eng"
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr \
       $(for l in $OCR_LANGS; do echo "tesseract-ocr-$l"; done) \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
WORKDIR /app/apps/server
COPY apps/server/pyproject.toml apps/server/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY apps/server/src src
RUN uv sync --frozen --no-dev
COPY fixtures /app/fixtures
COPY --from=web /repo/apps/web/dist /app/web
COPY --from=web /repo/apps/teacher/dist /app/teacher
ENV PATH="/app/apps/server/.venv/bin:$PATH" \
    WEB_DIST=/app/web \
    TEACHER_WEB_DIST=/app/teacher \
    FIXTURES_DIR=/app/fixtures \
    DATA_DIR=/data \
    HF_HOME=/models
VOLUME /data /models
EXPOSE 8000 8001
CMD ["saha-server"]

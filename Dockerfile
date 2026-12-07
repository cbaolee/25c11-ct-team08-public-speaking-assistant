FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.8.0 /uv /bin/uv

WORKDIR /app

# CPU-only torch keeps the image several GB smaller than the CUDA build.
COPY pyproject.toml uv.lock ./
RUN uv pip install --system torch --index-url https://download.pytorch.org/whl/cpu \
    && uv export --frozen --no-hashes --no-emit-project --no-dev \
       | grep -v -E '^(nvidia-|triton)' > /tmp/req.txt \
    && uv pip install --system -r /tmp/req.txt

# Download the embedding model at build time so the first start does not wait for it.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('all-MiniLM-L6-v2')"

COPY . .
EXPOSE 8000
CMD ["uvicorn", "src.app.main:app", "--host", "0.0.0.0", "--port", "8000"]

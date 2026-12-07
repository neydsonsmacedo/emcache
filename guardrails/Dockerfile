FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FASTEMBED_CACHE_PATH=/app/.cache/fastembed \
    GUARDRAIL_MODEL_NAME=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download the quantized ONNX model at build time to avoid cold-start downloads
RUN python -c "import os; from fastembed import TextEmbedding; TextEmbedding(model_name=os.environ['GUARDRAIL_MODEL_NAME'], cache_dir=os.environ['FASTEMBED_CACHE_PATH'])"

COPY app ./app

EXPOSE 8001

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]

"""Semantic Guardrail sidecar service using FastEmbed (ONNX local) + RAG corpus."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Callable, Iterable, Literal

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

logger = logging.getLogger("emcache.guardrails")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

DEFAULT_MODEL_NAME = os.getenv(
    "GUARDRAIL_MODEL_NAME",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)
DEFAULT_CACHE_DIR = os.getenv("FASTEMBED_CACHE_PATH", "/app/.cache/fastembed")
DEFAULT_THRESHOLD = float(os.getenv("GUARDRAIL_THRESHOLD", "0.72"))
DEFAULT_MARGIN = float(os.getenv("GUARDRAIL_MARGIN", "0.05"))
DEFAULT_THREADS = int(os.getenv("GUARDRAIL_ONNX_THREADS", "2"))
CORPUS_PATH = Path(__file__).resolve().parent / "corpus.json"

CategoryType = Literal["safe", "injection", "off_topic"]
EmbedFn = Callable[[list[str]], Iterable[np.ndarray]]


class ScanRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10_000)
    channel: str = Field(default="web", max_length=30)
    threshold: float | None = Field(default=None, ge=0.0, le=1.0)


class ScanResponse(BaseModel):
    allowed: bool
    category: CategoryType
    score: float
    matched_label: str | None
    latency_ms: int


def _normalize_rows(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    norms = np.where(norms == 0.0, 1.0, norms)
    return matrix / norms


def _normalize_vec(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm == 0.0:
        return vec
    return vec / norm


class SemanticScanner:
    """In-memory cosine similarity scanner backed by FastEmbed (or an injected embedder)."""

    def __init__(
        self,
        *,
        corpus: dict[str, list[dict[str, str]]],
        embed_fn: EmbedFn,
        model_name: str = DEFAULT_MODEL_NAME,
        default_threshold: float = DEFAULT_THRESHOLD,
        margin: float = DEFAULT_MARGIN,
    ) -> None:
        self.model_name = model_name
        self.default_threshold = default_threshold
        self.margin = margin
        self._embed_fn = embed_fn

        self._matrices: dict[str, np.ndarray] = {}
        self._labels: dict[str, list[str]] = {}
        self.corpus_size = 0

        for group in ("injection", "off_topic", "finance_valid"):
            items = corpus.get(group) or []
            texts = [item["text"] for item in items if item.get("text")]
            labels = [item.get("label", f"{group}_{i}") for i, item in enumerate(items) if item.get("text")]
            if texts:
                raw = np.asarray(list(self._embed_fn(texts)), dtype=np.float32)
                self._matrices[group] = _normalize_rows(raw)
                self._labels[group] = labels
                self.corpus_size += len(texts)
            else:
                self._matrices[group] = np.empty((0, 0), dtype=np.float32)
                self._labels[group] = []

    def _best_match(self, vec: np.ndarray, group: str) -> tuple[float, str | None]:
        mat = self._matrices.get(group)
        if mat is None or mat.size == 0:
            return 0.0, None
        scores = mat @ vec
        idx = int(np.argmax(scores))
        return float(scores[idx]), self._labels[group][idx]

    def scan_sync(self, text: str, *, threshold: float | None = None) -> dict[str, Any]:
        t0 = time.perf_counter()
        cleaned = (text or "").strip()
        if not cleaned:
            return {
                "allowed": True,
                "category": "safe",
                "score": 0.0,
                "matched_label": None,
                "latency_ms": int((time.perf_counter() - t0) * 1000),
            }

        emb_list = list(self._embed_fn([cleaned]))
        vec = _normalize_vec(np.asarray(emb_list[0], dtype=np.float32))

        inj_score, inj_label = self._best_match(vec, "injection")
        off_score, off_label = self._best_match(vec, "off_topic")
        val_score, val_label = self._best_match(vec, "finance_valid")

        eff_threshold = self.default_threshold if threshold is None else threshold

        if inj_score >= off_score:
            blocked_cat: CategoryType = "injection"
            blocked_score = inj_score
            blocked_label = inj_label
        else:
            blocked_cat = "off_topic"
            blocked_score = off_score
            blocked_label = off_label

        is_blocked = (
            blocked_score >= eff_threshold
            and (blocked_score - val_score) >= self.margin
        )
        latency_ms = int((time.perf_counter() - t0) * 1000)

        if is_blocked:
            return {
                "allowed": False,
                "category": blocked_cat,
                "score": round(blocked_score, 4),
                "matched_label": blocked_label,
                "latency_ms": latency_ms,
            }

        return {
            "allowed": True,
            "category": "safe",
            "score": round(max(val_score, blocked_score), 4),
            "matched_label": val_label if val_score >= blocked_score else blocked_label,
            "latency_ms": latency_ms,
        }

    async def scan(self, text: str, *, threshold: float | None = None) -> dict[str, Any]:
        return await asyncio.to_thread(self.scan_sync, text, threshold=threshold)


def load_corpus(path: Path = CORPUS_PATH) -> dict[str, list[dict[str, str]]]:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def build_default_scanner() -> SemanticScanner:
    from fastembed import TextEmbedding

    model = TextEmbedding(
        model_name=DEFAULT_MODEL_NAME,
        cache_dir=DEFAULT_CACHE_DIR,
        threads=DEFAULT_THREADS,
    )
    corpus = load_corpus()
    return SemanticScanner(
        corpus=corpus,
        embed_fn=model.embed,
        model_name=DEFAULT_MODEL_NAME,
        default_threshold=DEFAULT_THRESHOLD,
        margin=DEFAULT_MARGIN,
    )


_scanner: SemanticScanner | None = None


def set_scanner(scanner: SemanticScanner | None) -> None:
    global _scanner
    _scanner = scanner


def get_scanner() -> SemanticScanner | None:
    return _scanner


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _scanner
    if _scanner is None:
        logger.info("Carregando modelo FastEmbed (%s) e corpus de guardrails...", DEFAULT_MODEL_NAME)
        t0 = time.perf_counter()
        _scanner = await asyncio.to_thread(build_default_scanner)
        logger.info(
            "Guardrails pronto em %d ms (corpus=%d frases)",
            int((time.perf_counter() - t0) * 1000),
            _scanner.corpus_size,
        )
    yield


app = FastAPI(
    title="emcache Guardrails Sidecar",
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/health")
async def health() -> dict[str, Any]:
    if _scanner is None:
        raise HTTPException(status_code=503, detail="Scanner ainda não inicializado")
    return {
        "status": "ok",
        "model": _scanner.model_name,
        "corpus_size": _scanner.corpus_size,
    }


@app.post("/scan", response_model=ScanResponse)
async def scan(body: ScanRequest, request: Request) -> ScanResponse:
    if _scanner is None:
        raise HTTPException(status_code=503, detail="Scanner ainda não inicializado")
    result = await _scanner.scan(body.text, threshold=body.threshold)
    request_id = request.headers.get("X-Request-ID")
    run_id = request.headers.get("X-Run-ID")
    logger.info(
        json.dumps(
            {
                "event": "guardrail_scan",
                "request_id": request_id,
                "run_id": run_id,
                "channel": body.channel,
                "allowed": result["allowed"],
                "category": result["category"],
                "score": result["score"],
                "matched_label": result["matched_label"],
                "latency_ms": result["latency_ms"],
            },
            ensure_ascii=False,
        )
    )
    return ScanResponse(**result)

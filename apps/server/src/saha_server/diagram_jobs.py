"""Async progressive diagram analysis job manager, SSE broadcaster, and crop-hash cache."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import time
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Any

from saha_server.config import Settings
from saha_server.diagram_config import DiagramVisionSettings, load_diagram_vision_settings
from saha_server.diagram_pipeline.cloud_openrouter import (
    OpenRouterHttpFn,
    analyze_diagram_openrouter,
    ask_about_diagram_sync,
    check_openrouter_health_sync,
)
from saha_server.diagram_pipeline.extractor import (
    ExtractedCandidate,
    VectorPrimitiveSummary,
    extract_docx_structure,
    extract_image_diagram_candidates,
    extract_pdf_diagram_candidates,
)
from saha_server.diagram_pipeline.ocr import run_diagram_ocr, tesseract_version
from saha_server.diagram_pipeline.topology import build_and_validate_diagram
from saha_server.diagram_pipeline.vision import (
    HttpJsonFn,
    analyze_with_local_vision,
    check_local_vision_runtime,
    detect_compute_device,
)
from saha_server.limiters import BACKGROUND, BoundedSlotLimiter
from saha_server.repository import Repository, StoredDiagramCrop, now_iso
from saha_server.schemas import (
    CloudDiagramHealth,
    Diagram,
    DiagramAnalysisJob,
    DiagramAnalysisStatus,
    DiagramAskResponse,
    DiagramDomain,
    DiagramOcrResult,
    DiagramRuntimeHealth,
)
from saha_server.ulr_extractor import OcrTsvRunner

log = logging.getLogger(__name__)

_ACTIVE_STATUSES = frozenset(
    {
        "queued",
        "rendering_page",
        "detecting_diagram",
        "extracting_labels",
        "running_local_vision",
        "building_relationships",
        "validating_results",
    }
)


def compute_cache_key(
    *,
    doc_sha256: str,
    page: int,
    crop_hash: str,
    pipeline_version: str,
    model_id: str,
) -> str:
    raw = f"{doc_sha256}:{page}:{crop_hash}:{pipeline_version}:{model_id}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _initial_domain_cast(raw: str) -> DiagramDomain:
    allowed: set[str] = {
        "circuit",
        "optics",
        "graph",
        "flowchart",
        "block",
        "process",
        "network",
        "chart",
        "biological",
        "technical",
        "other",
    }
    return raw if raw in allowed else "other"  # type: ignore[return-value]


class DiagramJobManager:
    """Coordinates lazy page diagram detection, progressive async jobs, caching, and SSE."""

    def __init__(
        self,
        *,
        settings: Settings,
        repo: Repository,
        llm_limiter: BoundedSlotLimiter,
        vision_settings: DiagramVisionSettings | None = None,
        ocr_runner: OcrTsvRunner | None = None,
        http_fn: HttpJsonFn | None = None,
        openrouter_http_fn: OpenRouterHttpFn | None = None,
    ) -> None:
        self.settings = settings
        self.repo = repo
        self.llm_limiter = llm_limiter
        self.vision_settings = vision_settings or load_diagram_vision_settings(settings)
        self.ocr_runner = ocr_runner
        self.http_fn = http_fn
        self.openrouter_http_fn = openrouter_http_fn
        self._jobs: OrderedDict[str, DiagramAnalysisJob] = OrderedDict()
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._subscribers: dict[int, set[asyncio.Queue[DiagramAnalysisJob]]] = {}
        self._worker_lock = asyncio.Semaphore(self.vision_settings.diagram_max_concurrent)
        self._detected_pages: set[tuple[str, int]] = set()

    def crops_dir(self) -> Path:
        path = self.vision_settings.crops_dir(self.settings)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def crop_path(self, stored_name: str) -> Path:
        return self.crops_dir() / Path(stored_name).name

    def _save_candidate_crops(
        self, candidates: list[ExtractedCandidate]
    ) -> list[StoredDiagramCrop]:
        out: list[StoredDiagramCrop] = []
        cdir = self.crops_dir()
        for cand in candidates:
            stored_name = f"{cand.crop_hash}.png"
            target = cdir / stored_name
            if not target.is_file():
                target.write_bytes(cand.crop_png)
            self.repo.save_diagram_crop(
                doc_sha256=cand.doc_sha256,
                diagram_id=cand.diagram_id,
                page=cand.page,
                source_type=cand.source_type,
                section_label=cand.caption or cand.section_label,
                bbox=cand.bbox,
                detection_method=cand.detection_method,
                detection_confidence=cand.detection_confidence,
                crop_hash=cand.crop_hash,
                crop_stored_name=stored_name,
                vector_summary_json=(
                    cand.vector_summary.to_json() if cand.vector_summary is not None else None
                ),
            )
            saved = self.repo.get_diagram_crop(cand.doc_sha256, cand.diagram_id)
            if saved is not None:
                out.append(saved)
        return out

    def _chapter_source(self, chapter_id: int) -> tuple[str, str, bytes] | None:
        """Return (doc_sha256, media_type, raw_bytes) for the chapter's primary document."""
        detail = self.repo.chapter_detail(chapter_id)
        _, doc_sha256 = self.repo.pdf_fingerprint(chapter_id)
        if detail is None or not doc_sha256:
            return None
        primary = next((f for f in detail.files if f.kind in {"pdf", "notes"}), None)
        if primary is None:
            return None
        stored = self.repo.stored_file(primary.id)
        if stored is None:
            return None
        path = self.settings.files_dir / Path(stored.stored_name).name
        if not path.is_file():
            return None
        return doc_sha256, stored.media_type, path.read_bytes()

    def detect_candidates(
        self,
        chapter_id: int,
        *,
        page: int | None = None,
    ) -> list[StoredDiagramCrop]:
        """Detect and store diagram candidates for a page (PDF) or document (DOCX/image)."""
        src = self._chapter_source(chapter_id)
        if src is None:
            return []
        doc_sha256, media_type, raw = src

        existing = self.repo.list_diagram_crops(doc_sha256, page=page)
        if existing:
            return existing
        if page is not None and (doc_sha256, page) in self._detected_pages:
            return []

        dpi = self.vision_settings.diagram_crop_dpi
        max_dim = self.vision_settings.diagram_max_crop_dim
        extracted: list[ExtractedCandidate] = []
        if media_type == "application/pdf":
            pages = [page] if page is not None else None
            extracted = extract_pdf_diagram_candidates(
                raw, doc_sha256, page_numbers=pages, dpi=dpi, max_dim=max_dim
            )
            if page is not None:
                self._detected_pages.add((doc_sha256, page))
        elif (
            media_type == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ):
            sections = extract_docx_structure(raw, doc_sha256, max_dim=max_dim)
            all_cands = [c for sec in sections for c in sec.candidates]
            self._save_candidate_crops(all_cands)
            for sec in sections:
                self._detected_pages.add((doc_sha256, sec.section_index))
            return self.repo.list_diagram_crops(doc_sha256, page=page)
        elif media_type in {"image/png", "image/jpeg"}:
            detail = self.repo.chapter_detail(chapter_id)
            extracted = extract_image_diagram_candidates(
                raw, doc_sha256, title=detail.title if detail else "", max_dim=max_dim
            )
            self._detected_pages.add((doc_sha256, 1))

        if not extracted:
            return []
        return self._save_candidate_crops(extracted)

    def stub_diagram_from_crop(
        self, chapter_id: int, crop: StoredDiagramCrop, active_job: DiagramAnalysisJob | None = None
    ) -> Diagram:
        """Build an honest unanalyzed stub for a detected diagram crop."""
        status: DiagramAnalysisStatus = active_job.status if active_job else "queued"
        return Diagram(
            id=crop.diagram_id,
            title=crop.section_label or f"Diagram on page {crop.page}",
            page=crop.page,
            summary="Detected diagram awaiting local analysis.",
            nodes=[],
            edges=[],
            domain="other",
            origin="ocr-checked",
            status=status,
            source_type=(
                "docx"
                if crop.source_type == "docx"
                else ("image" if crop.source_type == "image" else "pdf")
            ),
            section_label=crop.section_label,
            bbox=crop.bbox,
            crop_url=f"/api/chapters/{chapter_id}/diagrams/{crop.diagram_id}/crop.png",
            crop_hash=crop.crop_hash,
            detection_method=crop.detection_method,
            detection_confidence=crop.detection_confidence,
            needs_review=crop.detection_confidence < 0.65,
            analysis_job_id=active_job.job_id if active_job else None,
        )

    def subscribe(self, chapter_id: int) -> asyncio.Queue[DiagramAnalysisJob]:
        queue: asyncio.Queue[DiagramAnalysisJob] = asyncio.Queue(maxsize=128)
        self._subscribers.setdefault(chapter_id, set()).add(queue)
        return queue

    def unsubscribe(self, chapter_id: int, queue: asyncio.Queue[DiagramAnalysisJob]) -> None:
        subs = self._subscribers.get(chapter_id)
        if subs is not None:
            subs.discard(queue)
            if not subs:
                self._subscribers.pop(chapter_id, None)

    def _publish(self, job: DiagramAnalysisJob) -> None:
        self._jobs[job.job_id] = job
        while len(self._jobs) > 128:
            self._jobs.popitem(last=False)
        self.repo.upsert_diagram_job(job)
        for q in list(self._subscribers.get(job.chapter_id, ())):
            if q.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    q.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                q.put_nowait(job)

    def get_job(self, job_id: str) -> DiagramAnalysisJob | None:
        return self._jobs.get(job_id) or self.repo.get_diagram_job(job_id)

    def _update_job(
        self,
        job_id: str,
        *,
        status: DiagramAnalysisStatus | None = None,
        stage_detail: str | None = None,
        cached: bool | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        processing_ms: int | None = None,
        partial_diagram: Diagram | None = None,
        diagram: Diagram | None = None,
    ) -> DiagramAnalysisJob | None:
        cur = self.get_job(job_id)
        if cur is None:
            return None
        updates: dict[str, Any] = {"updated_at": now_iso()}
        if status is not None:
            updates["status"] = status
        if stage_detail is not None:
            updates["stage_detail"] = stage_detail
        if cached is not None:
            updates["cached"] = cached
        if error_code is not None:
            updates["error_code"] = error_code
        if error_message is not None:
            updates["error_message"] = error_message
        if processing_ms is not None:
            updates["processing_ms"] = processing_ms
        if partial_diagram is not None:
            updates["partial_diagram"] = partial_diagram
        if diagram is not None:
            updates["diagram"] = diagram
        updated = cur.model_copy(update=updates)
        self._publish(updated)
        return updated

    async def enqueue_analysis(
        self,
        chapter_id: int,
        *,
        page: int | None = None,
        diagram_id: str | None = None,
        force: bool = False,
        preload_next: bool = True,
        use_cloud: bool = False,
        use_opensource_cloud: bool = False,
        cloud_base_url: str | None = None,
        cloud_model: str | None = None,
        cloud_api_key: str | None = None,
    ) -> list[DiagramAnalysisJob]:
        """Detect candidates if needed and enqueue asynchronous progressive analysis jobs."""
        if self.settings.diagram == "preverified":
            return []

        src = self._chapter_source(chapter_id)
        if src is None:
            return []
        doc_sha256, _, _ = src

        crops = self.detect_candidates(chapter_id, page=page)
        if diagram_id is not None:
            crops = [c for c in crops if c.diagram_id == diagram_id]
            if not crops:
                single = self.repo.get_diagram_crop(doc_sha256, diagram_id)
                if single is not None:
                    crops = [single]

        if not crops:
            return []

        allowed_cloud_hosts = {
            "https://router.huggingface.co/v1",
            "https://openrouter.ai/api/v1",
            self.vision_settings.diagram_online_base_url.strip().rstrip("/"),
        }
        safe_cloud_url = (cloud_base_url or "").strip().rstrip("/")
        if use_opensource_cloud and safe_cloud_url and safe_cloud_url not in allowed_cloud_hosts:
            safe_cloud_url = self.vision_settings.diagram_online_base_url.strip().rstrip("/")

        effective_cloud_model = (
            cloud_model or ""
        ).strip() or self.vision_settings.diagram_online_model
        openrouter_model = self.vision_settings.openrouter_diagram_model.strip()
        jobs_out: list[DiagramAnalysisJob] = []
        if use_cloud:
            model_id = f"openrouter:{openrouter_model}"
        elif use_opensource_cloud:
            model_id = f"online:{effective_cloud_model}"
        else:
            model_id = self.vision_settings.diagram_vision_model
        pipe_ver = self.vision_settings.diagram_pipeline_version

        for crop in crops:
            # 1. Deduplicate active jobs for the same diagram.
            active = self.repo.find_active_diagram_job(chapter_id, crop.diagram_id)
            if active is not None and not force:
                jobs_out.append(self.get_job(active.job_id) or active)
                continue

            # 2. Check crop-hash + model + pipeline cache.
            ckey = compute_cache_key(
                doc_sha256=doc_sha256,
                page=crop.page,
                crop_hash=crop.crop_hash,
                pipeline_version=pipe_ver,
                model_id=model_id,
            )
            if not force:
                cached_diag = self.repo.get_diagram_cache(ckey)
                if cached_diag is not None and cached_diag.status in {"complete", "partial"}:
                    now = now_iso()
                    restored = cached_diag.model_copy(
                        update={
                            "cached": True,
                            "crop_url": (
                                f"/api/chapters/{chapter_id}/diagrams/{crop.diagram_id}/crop.png"
                            ),
                        }
                    )
                    self.repo.save_extracted_diagram(doc_sha256, restored)
                    job = DiagramAnalysisJob(
                        job_id=uuid.uuid4().hex,
                        chapter_id=chapter_id,
                        doc_sha256=doc_sha256,
                        diagram_id=crop.diagram_id,
                        page=crop.page,
                        crop_hash=crop.crop_hash,
                        status=restored.status,
                        stage_detail="Loaded cached local analysis",
                        cached=True,
                        processing_ms=restored.processing_ms,
                        diagram=restored,
                        created_at=now,
                        updated_at=now,
                    )
                    self._publish(job)
                    jobs_out.append(job)
                    continue

            now = now_iso()
            job = DiagramAnalysisJob(
                job_id=uuid.uuid4().hex,
                chapter_id=chapter_id,
                doc_sha256=doc_sha256,
                diagram_id=crop.diagram_id,
                page=crop.page,
                crop_hash=crop.crop_hash,
                status="queued",
                stage_detail=(
                    f"Extracting diagram · Cloud queue ({openrouter_model})"
                    if use_cloud
                    else (
                        f"Queued for open-source Cloud AI ({effective_cloud_model})"
                        if use_opensource_cloud
                        else "Queued for local diagram analysis"
                    )
                ),
                cached=False,
                created_at=now,
                updated_at=now,
            )
            self._publish(job)
            task = asyncio.create_task(
                self._run_job(
                    job.job_id,
                    chapter_id,
                    crop,
                    ckey,
                    use_cloud=use_cloud,
                    use_opensource_cloud=use_opensource_cloud,
                    cloud_base_url=safe_cloud_url or None,
                    cloud_model=effective_cloud_model if use_opensource_cloud else None,
                    cloud_api_key=cloud_api_key,
                ),
                name=f"diagram-{job.job_id[:8]}",
            )
            self._tasks[job.job_id] = task
            task.add_done_callback(lambda _t, jid=job.job_id: self._tasks.pop(jid, None))
            jobs_out.append(job)

        # Gentle preload of page + 1 only when requested and queue isn't already busy.
        if (
            preload_next
            and self.vision_settings.diagram_preload_next
            and page is not None
            and diagram_id is None
        ):
            next_crops = self.detect_candidates(chapter_id, page=page + 1)
            if next_crops:
                first_next = next_crops[0]
                if not self.repo.find_active_diagram_job(chapter_id, first_next.diagram_id):
                    ckey = compute_cache_key(
                        doc_sha256=doc_sha256,
                        page=first_next.page,
                        crop_hash=first_next.crop_hash,
                        pipeline_version=pipe_ver,
                        model_id=model_id,
                    )
                    if self.repo.get_diagram_cache(ckey) is None:
                        await self.enqueue_analysis(
                            chapter_id,
                            page=first_next.page,
                            diagram_id=first_next.diagram_id,
                            force=False,
                            preload_next=False,
                        )
        return jobs_out

    async def cancel_job(self, job_id: str) -> DiagramAnalysisJob | None:
        task = self._tasks.get(job_id)
        if task is not None and not task.done():
            task.cancel()
        return self._update_job(
            job_id,
            status="failed",
            stage_detail="Analysis cancelled",
            error_code="cancelled",
            error_message="Diagram analysis was cancelled.",
        )

    async def shutdown(self) -> None:
        pending = list(self._tasks.values())
        for task in pending:
            task.cancel()
        for task in pending:
            with contextlib.suppress(asyncio.CancelledError):
                await task

    async def _run_job(
        self,
        job_id: str,
        chapter_id: int,
        crop: StoredDiagramCrop,
        cache_key: str,
        *,
        use_cloud: bool = False,
        use_opensource_cloud: bool = False,
        cloud_base_url: str | None = None,
        cloud_model: str | None = None,
        cloud_api_key: str | None = None,
    ) -> None:
        t0 = time.monotonic()
        if use_cloud:
            model_id = f"openrouter:{self.vision_settings.openrouter_diagram_model}"
        elif use_opensource_cloud:
            model_id = f"online:{cloud_model or self.vision_settings.diagram_online_model}"
        else:
            model_id = self.vision_settings.diagram_vision_model
        pipe_ver = self.vision_settings.diagram_pipeline_version
        log.info(
            "Diagram job started chapter_id=%s doc=%s diagram_id=%s job_id=%s model=%s",
            chapter_id,
            crop.doc_sha256[:12],
            crop.diagram_id,
            job_id,
            model_id,
        )
        try:
            async with self._worker_lock:
                self._update_job(
                    job_id,
                    status="rendering_page",
                    stage_detail="Preparing extracted diagram crop",
                )
                cpath = self.crop_path(crop.crop_stored_name)
                if not cpath.is_file():
                    self._update_job(
                        job_id,
                        status="failed",
                        stage_detail="Missing diagram crop file",
                        error_code="crop_missing",
                        error_message="Extracted diagram image could not be found on disk.",
                        processing_ms=int((time.monotonic() - t0) * 1000),
                    )
                    return
                crop_png = await asyncio.to_thread(cpath.read_bytes)

                self._update_job(
                    job_id,
                    status="detecting_diagram",
                    stage_detail=f"Using detected region ({crop.detection_method})",
                )
                vec_summary = VectorPrimitiveSummary.from_json(crop.vector_summary_json)

                # Stage C: Local OCR (independent from AI interpretation).
                self._update_job(
                    job_id,
                    status="extracting_labels",
                    stage_detail="Running local OCR on diagram labels",
                )
                ocr_result: DiagramOcrResult = await asyncio.to_thread(
                    run_diagram_ocr,
                    crop_png,
                    language=self.settings.ocr_language,
                    dpi=self.vision_settings.diagram_crop_dpi,
                    timeout_seconds=self.settings.ocr_timeout_seconds,
                    ocr_runner=self.ocr_runner,
                )
                partial_stub = self.stub_diagram_from_crop(chapter_id, crop).model_copy(
                    update={
                        "status": "running_local_vision",
                        "ocr": ocr_result,
                        "visible_labels": [t.text for t in ocr_result.tokens],
                        "analysis_job_id": job_id,
                    }
                )
                self._update_job(
                    job_id,
                    status="running_local_vision",
                    stage_detail=(
                        "Running cloud vision model"
                        if use_cloud
                        else (
                            f"Processing interactive structure with {model_id}"
                            if use_opensource_cloud
                            else f"Analyzing image with local {model_id}"
                        )
                    ),
                    partial_diagram=partial_stub,
                )

                # Stage D: Cloud Free VLM (explicit consent) or Local Vision-Language Model.
                base_url = self.vision_settings.effective_base_url(self.settings)
                if use_cloud:
                    vision = await analyze_diagram_openrouter(
                        crop_png,
                        diagram_id=crop.diagram_id,
                        page=crop.page,
                        vision_settings=self.vision_settings,
                        caption=crop.section_label,
                        ocr_result=ocr_result,
                        http_fn=self.http_fn,
                        openrouter_http_fn=self.openrouter_http_fn,
                    )
                else:
                    async with self.llm_limiter.slot(BACKGROUND):
                        vision = await analyze_with_local_vision(
                            crop_png,
                            vision_settings=self.vision_settings,
                            ollama_base_url=base_url,
                            keep_alive=self.settings.ollama_keep_alive,
                            caption=crop.section_label,
                            section_label=crop.section_label,
                            ocr_result=ocr_result,
                            http_fn=self.http_fn,
                            prefer_online_opensource=use_opensource_cloud,
                            cloud_base_url=cloud_base_url,
                            cloud_model=cloud_model,
                            cloud_api_key=cloud_api_key,
                        )

                # Stage E: OpenCV + Vector relationship tracing & verification.
                self._update_job(
                    job_id,
                    status="building_relationships",
                    stage_detail=(
                        "Validating components & checking relationships"
                        if use_cloud
                        else "Verifying connections and geometry with OpenCV"
                    ),
                )
                candidate = ExtractedCandidate(
                    diagram_id=crop.diagram_id,
                    doc_sha256=crop.doc_sha256,
                    page=crop.page,
                    source_type=(
                        "docx"
                        if crop.source_type == "docx"
                        else ("image" if crop.source_type == "image" else "pdf")
                    ),
                    section_label=crop.section_label,
                    caption=crop.section_label,
                    bbox=crop.bbox,
                    crop_png=crop_png,
                    crop_hash=crop.crop_hash,
                    detection_method=crop.detection_method,
                    detection_confidence=crop.detection_confidence,
                    initial_domain=_initial_domain_cast("other"),
                    needs_review=crop.detection_confidence < 0.65,
                    vector_summary=vec_summary,
                )

                self._update_job(
                    job_id,
                    status="validating_results",
                    stage_detail="Validating structured graph and uncertainties",
                )
                elapsed_ms = int((time.monotonic() - t0) * 1000)
                diagram = await asyncio.to_thread(
                    build_and_validate_diagram,
                    candidate=candidate,
                    ocr_result=ocr_result,
                    vision=vision,
                    chapter_id=chapter_id,
                    pipeline_version=pipe_ver,
                    analyzed_at=now_iso(),
                    processing_ms=elapsed_ms,
                    job_id=job_id,
                    confidence_threshold=self.settings.diagram_confidence_threshold,
                )

                self.repo.save_extracted_diagram(crop.doc_sha256, diagram)
                # Cache completed local vision+OCR analyses keyed by crop hash & model.
                if diagram.status == "complete":
                    self.repo.put_diagram_cache(
                        cache_key=cache_key,
                        doc_sha256=crop.doc_sha256,
                        page=crop.page,
                        crop_hash=crop.crop_hash,
                        pipeline_version=pipe_ver,
                        model_id=model_id,
                        status=diagram.status,
                        diagram=diagram,
                        processing_ms=elapsed_ms,
                    )

                final_status: DiagramAnalysisStatus = diagram.status
                self._update_job(
                    job_id,
                    status=final_status,
                    stage_detail=(
                        "Analysis complete"
                        if final_status == "complete"
                        else (
                            "Analysis finished — verify against source"
                            if final_status == "needs_review"
                            else (diagram.error_message or "Analysis finished with warnings")
                        )
                    ),
                    error_code=diagram.error_code,
                    error_message=diagram.error_message,
                    processing_ms=elapsed_ms,
                    diagram=diagram,
                )
                log.info(
                    "Diagram job finished chapter_id=%s diagram_id=%s "
                    "job_id=%s status=%s ms=%s err=%s",
                    chapter_id,
                    crop.diagram_id,
                    job_id,
                    diagram.status,
                    elapsed_ms,
                    diagram.error_code,
                )
        except asyncio.CancelledError:
            self._update_job(
                job_id,
                status="failed",
                stage_detail="Analysis cancelled",
                error_code="cancelled",
                error_message="Diagram analysis was cancelled.",
                processing_ms=int((time.monotonic() - t0) * 1000),
            )
            raise
        except Exception as err:
            elapsed_ms = int((time.monotonic() - t0) * 1000)
            log.exception(
                "Diagram job crashed chapter_id=%s diagram_id=%s job_id=%s: %s",
                chapter_id,
                crop.diagram_id,
                job_id,
                type(err).__name__,
            )
            self._update_job(
                job_id,
                status="failed",
                stage_detail="Diagram analysis failed",
                error_code="pipeline_error",
                error_message="Local diagram analysis failed safely; retry available.",
                processing_ms=elapsed_ms,
            )

    def runtime_health(self) -> DiagramRuntimeHealth:
        """Report truthful local vision model, OCR, compute device, and queue health."""
        model = self.vision_settings.diagram_vision_model
        base_url = self.vision_settings.effective_base_url(self.settings)
        check = check_local_vision_runtime(
            base_url,
            model,
            timeout_seconds=2.5,
            http_fn=self.http_fn,
            use_cache=self.http_fn is None,
        )
        ocr_ver = tesseract_version()
        ocr_ok = self.settings.ocr_enabled and ocr_ver != "unavailable"
        queued, running = self.repo.diagram_queue_counts()
        return DiagramRuntimeHealth(
            runtime_available=check.runtime_available,
            runtime_name="Ollama local vision" if check.runtime_available else "Ollama unavailable",
            model_name=model,
            model_available=check.model_available,
            ocr_available=ocr_ok,
            ocr_engine=ocr_ver,
            device=check.device or detect_compute_device(),
            last_success_at=self.repo.last_diagram_success_at(),
            queued_jobs=queued,
            running_jobs=running,
            pipeline_version=self.vision_settings.diagram_pipeline_version,
            detail=check.detail,
            cloud_configured=bool(
                self.vision_settings.openrouter_api_key is not None
                and self.vision_settings.openrouter_api_key.get_secret_value().strip()
            ),
            cloud_provider="OpenRouter",
            cloud_model=self.vision_settings.openrouter_diagram_model,
        )

    def cloud_health(self, *, force_refresh: bool = False) -> CloudDiagramHealth:
        """Verify OpenRouter free-tier model readiness without sending any student data."""
        return check_openrouter_health_sync(
            self.vision_settings,
            http_fn=self.http_fn,
            openrouter_http_fn=self.openrouter_http_fn,
            force_refresh=force_refresh,
        )

    async def ask_diagram(
        self,
        chapter_id: int,
        diagram_id: str,
        question: str,
        *,
        use_cloud: bool = False,
    ) -> DiagramAskResponse | None:
        _, doc_sha256 = self.repo.pdf_fingerprint(chapter_id)
        if not doc_sha256:
            return None
        crop = self.repo.get_diagram_crop(doc_sha256, diagram_id)
        if crop is None:
            self.detect_candidates(chapter_id)
            crop = self.repo.get_diagram_crop(doc_sha256, diagram_id)
        if crop is None:
            return None
        cpath = self.crop_path(crop.crop_stored_name)
        if not cpath.is_file():
            return None
        crop_png = await asyncio.to_thread(cpath.read_bytes)
        diagrams = self.repo.extracted_diagrams(doc_sha256)
        diagram = next((d for d in diagrams if d.id == diagram_id), None)
        if diagram is None:
            diagram = self.stub_diagram_from_crop(chapter_id, crop)
        base_url = self.vision_settings.effective_base_url(self.settings)
        return await asyncio.to_thread(
            ask_about_diagram_sync,
            crop_png,
            diagram=diagram,
            question=question,
            use_cloud=use_cloud,
            vision_settings=self.vision_settings,
            ollama_base_url=base_url,
            http_fn=self.http_fn,
            openrouter_http_fn=self.openrouter_http_fn,
        )

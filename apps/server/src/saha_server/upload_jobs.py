"""Progress tracking for chapter uploads with in-memory speed + SQLite persistence."""

from __future__ import annotations

import threading
import uuid
from collections import OrderedDict
from typing import TYPE_CHECKING

from saha_server.schemas import ChapterDetail, UploadJobStatus

if TYPE_CHECKING:
    from saha_server.repository import Repository

_MAX_JOBS = 64


class UploadJobStore:
    """Thread-safe recent chapter extraction jobs backed by SQLite when a repository is bound."""

    def __init__(self, max_jobs: int = _MAX_JOBS, repo: Repository | None = None) -> None:
        self._max_jobs = max_jobs
        self._repo = repo
        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, UploadJobStatus] = OrderedDict()

    def create(
        self, total_pages: int = 0, message: str = "Queued for processing."
    ) -> UploadJobStatus:
        job_id = uuid.uuid4().hex
        job = UploadJobStatus(
            job_id=job_id,
            status="queued",
            stage="queued",
            current_page=0,
            total_pages=total_pages,
            ocr_pages=0,
            message=message,
        )
        with self._lock:
            self._jobs[job_id] = job
            while len(self._jobs) > self._max_jobs:
                self._jobs.popitem(last=False)
        if self._repo is not None:
            self._repo.upsert_upload_job(job)
        return job

    def update(
        self,
        job_id: str,
        *,
        status: str | None = None,
        stage: str | None = None,
        current_page: int | None = None,
        total_pages: int | None = None,
        ocr_pages: int | None = None,
        message: str | None = None,
        chapter_id: int | None = None,
        chapter: ChapterDetail | None = None,
        error: str | None = None,
    ) -> UploadJobStatus | None:
        with self._lock:
            current = self._jobs.get(job_id)
            if current is None and self._repo is not None:
                current = self._repo.get_upload_job(job_id)
            if current is None:
                return None
            updates: dict[str, object] = {}
            if status is not None:
                updates["status"] = status
            if stage is not None:
                updates["stage"] = stage
            if current_page is not None:
                updates["current_page"] = current_page
            if total_pages is not None:
                updates["total_pages"] = total_pages
            if ocr_pages is not None:
                updates["ocr_pages"] = ocr_pages
            if message is not None:
                updates["message"] = message
            if chapter_id is not None:
                updates["chapter_id"] = chapter_id
            if chapter is not None:
                updates["chapter"] = chapter
            if error is not None:
                updates["error"] = error
            updated = current.model_copy(update=updates)
            self._jobs[job_id] = updated
        if self._repo is not None:
            self._repo.upsert_upload_job(updated)
        return updated

    def get(self, job_id: str) -> UploadJobStatus | None:
        with self._lock:
            cached = self._jobs.get(job_id)
        if cached is not None:
            return cached
        if self._repo is not None:
            return self._repo.get_upload_job(job_id)
        return None

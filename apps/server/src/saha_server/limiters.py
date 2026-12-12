"""Bounded concurrency and rate limiters shared across SAHA model/API endpoints."""

from __future__ import annotations

import asyncio
import heapq
import itertools
import time
from collections import deque
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

# Priorities for the shared local-LLM gate: lower runs first.
INTERACTIVE = 0
BACKGROUND = 1


class BoundedSlotLimiter:
    """Bounds concurrent executions and waiting queue depth for heavy local models.

    Waiters with a lower `priority` go first (interactive questions before background jobs);
    equal priorities keep arrival order. A waiter gives up after `wait_timeout_s`.
    """

    def __init__(
        self,
        max_concurrent: int,
        max_queue: int,
        error_factory: Callable[[], Exception],
        *,
        wait_timeout_s: float | None = None,
    ) -> None:
        self._free = max(1, max_concurrent)
        self._capacity = max(1, max_concurrent) + max(0, max_queue)
        self._active = 0
        self._error_factory = error_factory
        self._wait_timeout_s = wait_timeout_s
        self._waiters: list[tuple[int, int, asyncio.Future[None]]] = []
        self._order = itertools.count()

    @asynccontextmanager
    async def slot(self, priority: int = 0) -> AsyncIterator[None]:
        if self._active >= self._capacity:
            raise self._error_factory()
        self._active += 1
        try:
            await self._acquire(priority)
            try:
                yield
            finally:
                self._release()
        finally:
            self._active -= 1

    async def _acquire(self, priority: int) -> None:
        if self._free > 0 and not self._waiters:
            self._free -= 1
            return
        granted: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        heapq.heappush(self._waiters, (priority, next(self._order), granted))
        try:
            await asyncio.wait_for(asyncio.shield(granted), self._wait_timeout_s)
        except BaseException as error:
            if granted.done() and not granted.cancelled():
                self._release()  # the slot arrived as we gave up: pass it on
            else:
                granted.cancel()
            if isinstance(error, TimeoutError):
                raise self._error_factory() from error
            raise

    def _release(self) -> None:
        while self._waiters:
            _, _, granted = heapq.heappop(self._waiters)
            if not granted.cancelled():
                granted.set_result(None)
                return
        self._free += 1


class SlidingWindowLimiter:
    """Bounded per-client rate limiter for API routes."""

    def __init__(
        self,
        *,
        max_requests: int = 30,
        window_seconds: float = 60.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_requests = max(1, max_requests)
        self.window_seconds = max(1.0, window_seconds)
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}

    def check(self, key: str) -> tuple[bool, int]:
        now = self._clock()
        cutoff = now - self.window_seconds
        bucket = self._hits.setdefault(key, deque())
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            retry = max(1, int(bucket[0] + self.window_seconds - now + 0.999))
            return (False, retry)
        bucket.append(now)
        if len(self._hits) > 1024:
            stale = [k for k, v in self._hits.items() if not v or v[-1] <= cutoff]
            for k in stale:
                self._hits.pop(k, None)
        return (True, 0)

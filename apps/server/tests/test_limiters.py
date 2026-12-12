import asyncio

import pytest

from saha_server.limiters import BoundedSlotLimiter


class BusyError(Exception):
    pass


def test_interactive_waiters_go_before_background_and_timeouts_raise_busy() -> None:
    async def scenario() -> list[str]:
        gate = BoundedSlotLimiter(1, 3, BusyError, wait_timeout_s=0.5)
        order: list[str] = []
        release = asyncio.Event()

        async def run(name: str, priority: int) -> None:
            async with gate.slot(priority):
                order.append(name)
                if name == "first":
                    await release.wait()

        first = asyncio.create_task(run("first", 0))
        await asyncio.sleep(0)
        background = asyncio.create_task(run("background", 1))
        await asyncio.sleep(0)
        interactive = asyncio.create_task(run("interactive", 0))
        await asyncio.sleep(0)
        # One running plus three waiting fills the queue; the next caller is refused.
        extra = asyncio.create_task(run("extra", 1))
        await asyncio.sleep(0)
        with pytest.raises(BusyError):
            async with gate.slot():
                pass
        release.set()
        await asyncio.gather(first, background, interactive, extra)

        # A waiter that times out gets BusyError and does not leak the slot.
        fast = BoundedSlotLimiter(1, 1, BusyError, wait_timeout_s=0.01)
        async with fast.slot():
            with pytest.raises(BusyError):
                async with fast.slot():
                    pass
        async with fast.slot():
            order.append("after-timeout")
        return order

    order = asyncio.run(scenario())
    assert order[:4] == ["first", "interactive", "background", "extra"]
    assert order[-1] == "after-timeout"

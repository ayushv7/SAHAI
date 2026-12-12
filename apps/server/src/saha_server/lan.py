"""Finds the address other devices on the school network use to reach this server."""

import socket

LOOPBACK = "127.0.0.1"


def lan_address() -> str:
    # Connecting a UDP socket sends no packets; it only asks the OS which interface it would use.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("10.254.254.254", 1))
            address: str = probe.getsockname()[0]
        except OSError:
            return LOOPBACK
    return address

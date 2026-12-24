"""Ephemeral offline server for the browser, Inspector and JS client contract tests."""

import os
import socket
from urllib.parse import urlsplit

import uvicorn

from twiggy.store import now
from twiggy.web import create_app

offset = 0
test_url = os.getenv("TEST_DATABASE_URL")
if test_url and urlsplit(test_url).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise ValueError("Use a local test database only")
app = create_app(clock=lambda: now() + offset, database_url=test_url)


@app.post("/_test/advance/{ms}")
async def advance(ms: int):
    global offset
    offset += ms
    return offset


class TestServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        print(sock.getsockname()[1], flush=True)


if __name__ == "__main__":
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        TestServer(uvicorn.Config(app, log_level="error", access_log=False)).run(sockets=[sock])

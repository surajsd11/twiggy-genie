"""Ephemeral offline server for the browser, Inspector and JS client contract tests."""

import socket

import uvicorn

from twiggy.store import now
from twiggy.web import create_app

offset = 0
app = create_app(clock=lambda: now() + offset)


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

"""Run with python server.py. Only this Python service is needed in production."""

import os

import uvicorn
from dotenv import dotenv_values

from twiggy.catalog import ROOT
from twiggy.provider import Groq
from twiggy.web import create_app


def database_url():
    if "DATABASE_URL" in os.environ:
        return os.environ["DATABASE_URL"]
    path = ROOT / ".env.neon"
    if not path.is_file():
        return None
    url = dotenv_values(path, interpolate=False).get("DATABASE_URL")
    if not url:
        raise RuntimeError("Missing DATABASE_URL in Neon configuration")
    return url


def application():
    return create_app(
        os.getenv("DB_PATH", str(ROOT / "twiggy.db")),
        None if os.getenv("TWIGGY_OFFLINE") == "1" else Groq(),
        database_url=database_url(),
    )


if __name__ == "__main__":
    uvicorn.run(
        application(),
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "4173")),
        log_level="warning",
        access_log=False,
    )

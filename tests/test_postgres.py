import asyncio
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from urllib.parse import urlsplit

import certifi
import psycopg
import pytest
from psycopg import sql

from migrate import migrate
from twiggy.postgres import options
from twiggy.store import Store, fresh


def test_remote_database_requires_tls():
    url = "postgresql://example.com/db?sslmode=disable"
    for suffix in ("", "&sslrootcert=system"):
        params = options(url + suffix)
        assert params["sslmode"] == "verify-full"
        assert params["sslrootcert"] == certifi.where()
    assert options(url + "&sslrootcert=custom.pem")["sslrootcert"] == "custom.pem"
    with pytest.raises(ValueError):
        Store(":memory:", database_url="")


@pytest.fixture
def database():
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set TEST_DATABASE_URL for disposable local PostgreSQL tests")
    assert urlsplit(url).hostname in ("localhost", "127.0.0.1", "::1")
    schema = "test_" + uuid.uuid4().hex
    name = sql.Identifier(schema)
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE SCHEMA {}").format(name))
        try:
            yield url + ("&" if "?" in url else "?") + "options=-csearch_path%3D" + schema
        finally:
            conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(name))


def test_migrate_restart_and_locking(database, tmp_path):
    path = tmp_path / "source.db"
    login = {"email": "sample@example.test", "password": "disposable test password"}
    with closing(Store(path).db) as db:
        db.execute("INSERT INTO sessions VALUES(?,?)", ("legacy", "{}"))
    old = Store(path)
    owner, cookie = asyncio.run(old.browser("", "signup", login))
    token = old.personal_token(owner)
    with old.user(owner) as (s, _):
        s["lines"] = {"D0001": 1}
        s["orders"] = [{"id": "order-1"}]
    old.db.close()
    assert migrate(path, database) == {"users": 1, "credentials": 2, "sessions": 1}
    with pytest.raises(ValueError, match="empty"):
        migrate(path, database)

    store = Store(None, database_url=database)
    try:
        assert store.resolve(cookie, "web") == owner
        assert store.resolve(token, "mcp") == owner
        assert asyncio.run(store.browser("", "login", login))[0] == owner

        def increment(_):
            with store.user(owner) as (data, _email):
                data["lines"]["D0001"] += 1

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(increment, range(8)))
    finally:
        store.db.close()

    reopened = Store(None, database_url=database)
    try:
        with reopened.user(owner) as (data, _):
            assert data["lines"] == {"D0001": 9}
            assert data["orders"] == [{"id": "order-1"}]
    finally:
        reopened.db.close()


def test_failed_import_rolls_back(database, tmp_path):
    path = tmp_path / "invalid.db"
    old = Store(path)
    old.create(fresh())
    old.db.execute("PRAGMA foreign_keys=OFF")
    old.issue("missing-user", "web")
    old.db.close()
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        migrate(path, database)
    with psycopg.connect(database) as conn:
        assert conn.execute("SELECT count(*) FROM users").fetchone() == (0,)


def test_local_neon_config(monkeypatch, tmp_path):
    import server

    monkeypatch.setattr(server, "ROOT", tmp_path)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert server.database_url() is None
    path = tmp_path / ".env.neon"
    path.write_text("DATABASE_URL=postgresql://localhost/local")
    assert server.database_url() == "postgresql://localhost/local"
    path.write_text("")
    with pytest.raises(RuntimeError):
        server.database_url()
    monkeypatch.setenv("DATABASE_URL", "postgresql://localhost/deployed")
    assert server.database_url() == "postgresql://localhost/deployed"

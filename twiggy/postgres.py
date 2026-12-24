"""PostgreSQL adapter for the small fixed set of parameterized Store queries."""

from contextlib import contextmanager
from contextvars import ContextVar

import certifi
from psycopg import Error
from psycopg.conninfo import conninfo_to_dict
from psycopg_pool import ConnectionPool

SCHEMA = (
    "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL)",
    """CREATE TABLE IF NOT EXISTS users(
        id TEXT PRIMARY KEY, email TEXT UNIQUE, salt TEXT, password BYTEA, data TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS credentials(
        digest TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), kind TEXT, expires BIGINT)""",
    "CREATE INDEX IF NOT EXISTS credentials_owner ON credentials(user_id, kind)",
)


def options(url):
    if not url or not url.startswith(("postgres://", "postgresql://")):
        raise ValueError("DATABASE_URL must be a PostgreSQL URL")
    try:
        params = conninfo_to_dict(url)
    except Error:
        raise ValueError("Malformed PostgreSQL URL") from None
    if not params.get("host"):
        raise ValueError("Database host required")
    if params["host"] not in {"localhost", "127.0.0.1", "::1"}:
        params["sslmode"] = "verify-full"
        # Bundled libpq can resolve "system" to an empty trust store in slim images.
        if params.get("sslrootcert", "system") == "system":
            params["sslrootcert"] = certifi.where()
    return dict(params, connect_timeout=10, autocommit=True, prepare_threshold=None)


class Postgres:
    def __init__(self, url):
        self.active = ContextVar("pg_transaction", default=None)
        self.pool = ConnectionPool(
            kwargs=options(url),
            min_size=0,
            max_size=4,
            max_idle=60,
            timeout=15,
            check=ConnectionPool.check_connection,
            open=True,
        )
        try:
            with self.transaction() as conn:
                for statement in SCHEMA:
                    conn.execute(statement)
        except BaseException:
            self.close()
            raise

    @contextmanager
    def transaction(self):
        with self.pool.connection() as conn, conn.transaction():
            token = self.active.set(conn)
            try:
                yield conn
            finally:
                self.active.reset(token)

    def execute(self, query, args):
        # Store SQL uses ? only for placeholders. Never interpolate user values.
        sql = query.replace("?", "%s")
        conn = self.active.get()
        if conn is not None:
            return conn.execute(sql, args)
        with self.pool.connection() as conn:
            # Standard psycopg cursors buffer results before the pool checkout ends.
            return conn.execute(sql, args)

    def close(self):
        self.pool.close()

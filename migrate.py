"""Explicit, one-time import into an empty PostgreSQL database. No dotenv access."""

import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from twiggy.postgres import Postgres

TABLES = {
    "users": "id,email,salt,password,data",
    "credentials": "digest,user_id,kind,expires",
    "sessions": "id,data",
}


def migrate(path, url):
    uri = Path(path).resolve(strict=True).as_uri() + "?mode=ro"
    counts = {}
    with closing(sqlite3.connect(uri, uri=True)) as source:
        source.execute("BEGIN")
        if source.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("Invalid SQLite snapshot")
        with closing(Postgres(url)) as target, target.transaction() as conn:
            conn.execute("LOCK TABLE users, credentials, sessions IN ACCESS EXCLUSIVE MODE NOWAIT")
            for table in TABLES:
                if conn.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
                    raise ValueError("Destination must be empty")
            for table, columns in TABLES.items():
                rows = source.execute(f"SELECT {columns} FROM {table}")
                counts[table] = 0
                with conn.cursor().copy(f"COPY {table} ({columns}) FROM STDIN") as copy:
                    for row in rows:
                        copy.write_row(row)
                        counts[table] += 1
                if conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0] != counts[table]:
                    raise ValueError("Row count mismatch")
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        print("Imported rows:", migrate(args.snapshot, os.environ["DATABASE_URL"]))
    except Exception:  # noqa: BLE001 - suppress connection details and row contents
        raise SystemExit(
            "Import failed. Check the SQLite snapshot, DATABASE_URL and empty target. "
            "No partial rows were committed."
        ) from None

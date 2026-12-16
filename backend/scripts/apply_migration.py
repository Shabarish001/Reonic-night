"""Check the remote database for conflicts, then apply migrations/001_initial.sql.

Usage (from backend/, with psycopg installed via requirements-dev.txt):
    python scripts/apply_migration.py            # report only (dry run)
    python scripts/apply_migration.py --apply    # apply after the checks pass

Reads SUPABASE_DB_URL from backend/.env or the environment. Use the Session pooler
string if your network has no IPv6. The password is never printed.
"""
import sys
from pathlib import Path

import psycopg
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent
OURS = {
    "homes": {"id", "label", "created_at", "metadata"},
    "assets": {"id", "home_id", "kind", "storage_path", "mime_type", "metadata", "created_at"},
    "pipeline_runs": {"id", "home_id", "schema_version", "status", "stage", "observations", "errors", "metrics", "created_at", "completed_at"},
    "surveys": {"id", "run_id", "home_id", "schema_version", "result", "created_at"},
    "evaluations": {"id", "run_id", "metrics", "details", "created_at"},
}


class _Env(BaseSettings):
    model_config = SettingsConfigDict(env_file=(ROOT.parent / ".env", ROOT / ".env"), extra="ignore")
    supabase_db_url: str = ""


def main() -> int:
    apply = "--apply" in sys.argv
    url = _Env().supabase_db_url
    if not url or "[YOUR-DATABASE-PASSWORD]" in url:
        print("SUPABASE_DB_URL is not set in backend/.env (or still has the password placeholder).")
        return 2
    with psycopg.connect(url, connect_timeout=15) as conn:
        cols: dict[str, set[str]] = {}
        for t, c in conn.execute(
            "select table_name, column_name from information_schema.columns where table_schema = 'public'"
        ):
            cols.setdefault(t, set()).add(c)
        print("Existing public tables:", sorted(cols) or "none")
        conflicts = []
        for table, ours in OURS.items():
            if table in cols:
                missing = ours - cols[table]
                if missing:
                    conflicts.append(f"{table}: existing table lacks columns {sorted(missing)}")
                else:
                    print(f"  {table}: already exists with compatible columns (will be left as is)")
        bucket = conn.execute("select public from storage.buckets where id = 'site-visits'").fetchone()
        print("Bucket site-visits:", "missing" if bucket is None else f"exists, public={bucket[0]}")
        if conflicts:
            print("CONFLICTS, not applying:")
            for c in conflicts:
                print(" -", c)
            return 1
        if not apply:
            print("No conflicts. Re-run with --apply to apply the migration.")
            return 0
        conn.execute((ROOT / "migrations" / "001_initial.sql").read_text(encoding="utf-8"))
        conn.commit()
        print("Migration applied.")
        bucket = conn.execute("select public from storage.buckets where id = 'site-visits'").fetchone()
        print("Bucket site-visits:", "missing" if bucket is None else f"exists, public={bucket[0]}")
        rls = conn.execute(
            "select relname, relrowsecurity from pg_class where relname = any(%s) and relnamespace = 'public'::regnamespace",
            (list(OURS),),
        ).fetchall()
        print("RLS enabled:", dict(rls))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


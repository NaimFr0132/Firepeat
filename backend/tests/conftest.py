"""Tes memakai basis data terpisah `firepeat_test` pada PostGIS yang sama."""
import os

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

base = make_url(os.environ["DATABASE_URL"])
os.environ["DATABASE_URL"] = base.set(database="firepeat_test").render_as_string(hide_password=False)
os.environ.setdefault("DEMO_PASSWORD", "sandi-uji-12345")

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def database():
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.execute(text("DROP DATABASE IF EXISTS firepeat_test WITH (FORCE)"))
        # PostgreSQL laptop: PostGIS sudah ada di template karena akun aplikasi bukan superuser.
        local = c.scalar(text("SELECT 1 FROM pg_database WHERE datname = 'firepeat_template'"))
        c.execute(text("CREATE DATABASE firepeat_test" + (" TEMPLATE firepeat_template" if local else "")))
    command.upgrade(Config("alembic.ini"), "head")
    from scripts.seed_demo import main
    main()
    # Seed tidak memuat hotspot; tes memakai contoh yang sama dengan tombol "Muat hotspot contoh".
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import Site
    from app.modules.gis import fixture_hotspots, import_hotspots
    with SessionLocal.begin() as session:
        import_hotspots(session, session.scalar(select(Site).where(Site.code == "demo")), fixture_hotspots())


@pytest.fixture
def db():
    from app.db import SessionLocal
    with SessionLocal() as session:
        yield session


def login(role: str) -> TestClient:
    from app.main import app
    from app.modules.auth import attempts
    attempts.clear()
    client = TestClient(app, headers={"X-Firepeat-Client": "web"})
    r = client.post("/api/v1/auth/login", json={"email": f"{role}@firepeat.local",
                                                "password": os.environ["DEMO_PASSWORD"]})
    assert r.status_code == 200, r.text
    sites = {s["code"]: s["id"] for s in r.json()["sites"]}
    client.base = f"/api/v1/sites/{sites['demo']}"
    client.live = f"/api/v1/sites/{sites['live-01']}"
    return client


@pytest.fixture
def admin():
    return login("admin")


@pytest.fixture
def operator():
    return login("operator")


@pytest.fixture
def viewer():
    return login("viewer")

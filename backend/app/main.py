import asyncio
import logging
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core import ApiError
from app.db import engine
from app.modules import alerts, auth, commands, config, gis, inventory, realtime, reports, risk, telemetry

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","l":"%(levelname)s","n":"%(name)s","m":"%(message)s"}')


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = asyncio.create_task(realtime.broadcast_loop())
    yield
    task.cancel()


app = FastAPI(title="FIREPEAT API", version="0.1.0", lifespan=lifespan,
              docs_url="/api/docs", openapi_url="/api/openapi.json")


def error(status: int, code: str, message: str, details=None):
    return JSONResponse({"error": {"code": code, "message": message, "request_id": uuid4().hex[:12],
                                   "details": details or {}}}, status)


@app.middleware("http")
async def csrf(request: Request, call_next):
    # Header khusus tidak bisa dikirim form atau situs lain tanpa izin CORS, yang memang tidak dibuka.
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("x-firepeat-client") != "web":
        return error(403, "CSRF", "Permintaan ditolak")
    return await call_next(request)


@app.exception_handler(ApiError)
async def api_error(_, exc: ApiError):
    return error(exc.status, exc.code, exc.message, exc.details)


@app.exception_handler(RequestValidationError)
async def validation_error(_, exc: RequestValidationError):
    fields = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return error(422, "VALIDATION", "Periksa kembali isian: " + ", ".join(f["field"] for f in fields),
                 {"fields": fields})


for module in (auth, alerts, telemetry, config, commands, risk, gis, inventory, reports, realtime):
    app.include_router(module.router, prefix="/api/v1")


@app.get("/api/v1/health/live")
def live():
    return {"status": "ok"}


@app.get("/api/v1/health/ready")
def ready():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:
        return error(503, "DB_UNAVAILABLE", "Basis data tidak tersedia")
    return {"status": "ok"}

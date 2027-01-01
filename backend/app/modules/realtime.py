import asyncio
import logging
from uuid import UUID

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select

from app.core import COOKIE, membership, session_user
from app.db import SessionLocal
from app.models import OutboxEvent, Site

router = APIRouter()
log = logging.getLogger("firepeat.realtime")
clients: dict[WebSocket, UUID] = {}


def authorize(token: str | None, site_id: UUID) -> bool:
    with SessionLocal() as db:
        user = session_user(db, token)
        return bool(user and membership(db, user.id, site_id))


def fetch(cursor: int | None):
    with SessionLocal() as db:
        if cursor is None:
            return db.scalar(select(func.max(OutboxEvent.id))) or 0, []
        rows = db.execute(select(OutboxEvent, Site.data_mode).join(Site).where(OutboxEvent.id > cursor)
                          .order_by(OutboxEvent.id).limit(500)).all()
        return (rows[-1][0].id if rows else cursor), [
            (e.site_id, jsonable_encoder({"event_id": f"evt-{e.id}", "event_type": e.event_type,
                                          "site_id": e.site_id, "data_mode": mode, "created_at": e.created_at,
                                          "resource_id": e.resource_id, "payload": e.payload}))
            for e, mode in rows]


async def broadcast_loop():
    # shortcut: polling outbox 300 ms; transaksi yang commit terbalik bisa terlewat, klien memuat ulang tiap 15 detik
    cursor = None
    while True:
        if not clients:
            cursor = None
            await asyncio.sleep(0.3)
            continue
        try:
            cursor, events = await run_in_threadpool(fetch, cursor)
            for site_id, event in events:
                for socket, subscribed in list(clients.items()):
                    if subscribed == site_id:
                        try:
                            await asyncio.wait_for(socket.send_json(event), 2)
                        except Exception:
                            clients.pop(socket, None)
        except Exception:
            log.exception("siaran event gagal")
            await asyncio.sleep(2)
        await asyncio.sleep(0.3)


@router.websocket("/ws")
async def ws(socket: WebSocket, site_id: UUID):
    # Cookie SameSite=Strict tidak dikirim browser dari situs lain, sehingga handshake lintas situs ditolak.
    if not await run_in_threadpool(authorize, socket.cookies.get(COOKIE), site_id):
        await socket.close(4401)
        return
    await socket.accept()
    clients[socket] = site_id
    try:
        while True:
            await socket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        clients.pop(socket, None)

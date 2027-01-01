"""Auth, otorisasi per site, error envelope, event, dan audit yang dipakai semua modul."""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error
from fastapi import Cookie, Depends
from geoalchemy2.shape import to_shape
from shapely.geometry import mapping
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AppUser, AuditLog, OutboxEvent, Site, UserSession, UserSiteRole, now

COOKIE = "firepeat_session"
RANK = {"VIEWER": 0, "OPERATOR": 1, "ADMIN": 2}
hasher = PasswordHasher()


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details or {}


def verify_password(hashed: str, password: str) -> bool:
    try:
        return hasher.verify(hashed, password)
    except Argon2Error:
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


def session_user(db: Session, token: str | None) -> AppUser | None:
    if not token:
        return None
    return db.scalar(
        select(AppUser).join(UserSession, UserSession.user_id == AppUser.id).where(
            UserSession.token_hash == hash_token(token),
            UserSession.expires_at > now(), AppUser.active))


def current_user(db: Session = Depends(get_db), firepeat_session: str | None = Cookie(None)) -> AppUser:
    user = session_user(db, firepeat_session)
    if not user:
        raise ApiError(401, "UNAUTHENTICATED", "Silakan masuk terlebih dahulu")
    return user


@dataclass
class Ctx:
    db: Session
    user: AppUser
    site: Site
    role: str

    def get(self, model, id_: UUID, label: str):
        """Ambil baris milik site ini; milik site lain diperlakukan sebagai tidak ada."""
        row = self.db.get(model, id_)
        if row is None or row.site_id != self.site.id:
            raise ApiError(404, "NOT_FOUND", f"{label} tidak ditemukan")
        return row

    def audit(self, action: str, entity, **details):
        audit(self.db, self.site.id, self.user.id, action, entity, **details)

    def emit(self, event_type: str, resource_id, **payload):
        emit(self.db, self.site.id, event_type, resource_id, **payload)


def membership(db: Session, user_id: UUID, site_id: UUID):
    return db.execute(
        select(Site, UserSiteRole.role).join(UserSiteRole, UserSiteRole.site_id == Site.id)
        .where(Site.id == site_id, UserSiteRole.user_id == user_id, Site.active)).first()


def require(role: str):
    def dependency(site_id: UUID, db: Session = Depends(get_db), user: AppUser = Depends(current_user)) -> Ctx:
        row = membership(db, user.id, site_id)
        if not row:
            raise ApiError(404, "NOT_FOUND", "Site tidak ditemukan")
        if RANK[row.role] < RANK[role]:
            raise ApiError(403, "FORBIDDEN", f"Tindakan ini membutuhkan peran {role}")
        return Ctx(db, user, row.Site, row.role)
    return dependency


Viewer = Depends(require("VIEWER"))
Operator = Depends(require("OPERATOR"))
Admin = Depends(require("ADMIN"))


def emit(db: Session, site_id: UUID, event_type: str, resource_id, **payload):
    db.add(OutboxEvent(site_id=site_id, event_type=event_type, resource_id=str(resource_id), payload=payload))


def audit(db: Session, site_id, actor_id, action: str, entity, **details):
    db.flush()  # entity baru perlu id
    db.add(AuditLog(site_id=site_id, actor_id=actor_id, action=action,
                    entity_type=entity.__tablename__, entity_id=entity.id, details=details))


def geojson(value) -> dict | None:
    return None if value is None else mapping(to_shape(value))


def point(lon: float, lat: float) -> str:
    return f"SRID=4326;POINT({lon} {lat})"


def row_dict(row, *skip: str) -> dict:
    out = {}
    for column in row.__table__.columns:
        if column.name in skip:
            continue
        value = getattr(row, column.name)
        out[column.name] = geojson(value) if value is not None and column.name in (
            "location", "boundary", "route_geometry") else value
    return out


def age_seconds(value: datetime | None) -> float | None:
    return None if value is None else (now() - value).total_seconds()

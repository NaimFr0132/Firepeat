import time
from collections import defaultdict, deque
from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Cookie, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core import (COOKIE, Admin, ApiError, Ctx, audit, current_user, hash_token, hasher, new_token,
                      verify_password)
from app.db import get_db
from app.models import AppUser, Site, UserSession, UserSiteRole, now
from app.settings import settings

router = APIRouter()
# shortcut: pembatas login di memori satu proses, pindahkan ke DB bila API dijalankan lebih dari satu worker
attempts: dict[str, deque] = defaultdict(deque)
DUMMY_HASH = hasher.hash("firepeat-dummy")


class LoginIn(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)


def throttle(key: str, limit: int = 8, window: int = 60):
    hits = attempts[key]
    while hits and hits[0] < time.monotonic() - window:
        hits.popleft()
    if len(hits) >= limit:
        raise ApiError(429, "RATE_LIMITED", "Terlalu banyak percobaan. Coba lagi dalam satu menit")
    hits.append(time.monotonic())


def me_payload(db: Session, user: AppUser) -> dict:
    rows = db.execute(select(Site, UserSiteRole.role).join(UserSiteRole).where(
        UserSiteRole.user_id == user.id, Site.active).order_by(Site.data_mode.desc(), Site.name))
    return {"id": user.id, "email": user.email, "display_name": user.display_name,
            "sites": [{"id": s.id, "code": s.code, "name": s.name, "data_mode": s.data_mode,
                       "timezone": s.timezone, "role": role} for s, role in rows]}


@router.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    throttle(f"{request.client.host if request.client else ''}|{email}")
    user = db.scalar(select(AppUser).where(AppUser.email == email, AppUser.active))
    # Hash tetap dihitung untuk email yang tidak ada agar waktunya tidak membocorkan akun.
    if not verify_password(user.password_hash if user else DUMMY_HASH, body.password) or not user:
        raise ApiError(401, "INVALID_CREDENTIALS", "Email atau kata sandi salah")
    token = new_token()
    db.execute(delete(UserSession).where(UserSession.expires_at < now()))
    db.add(UserSession(token_hash=hash_token(token), user_id=user.id,
                       expires_at=now() + timedelta(hours=settings.session_hours)))
    db.commit()
    response.set_cookie(COOKIE, token, httponly=True, samesite="strict", secure=settings.cookie_secure,
                        max_age=settings.session_hours * 3600, path="/")
    return me_payload(db, user)


@router.post("/auth/logout", status_code=204)
def logout(response: Response, db: Session = Depends(get_db), firepeat_session: str | None = Cookie(None)):
    if firepeat_session:
        db.execute(delete(UserSession).where(UserSession.token_hash == hash_token(firepeat_session)))
        db.commit()
    response.delete_cookie(COOKIE, path="/")


@router.get("/auth/me")
def me(user: AppUser = Depends(current_user), db: Session = Depends(get_db)):
    return me_payload(db, user)


@router.get("/sites")
def sites(user: AppUser = Depends(current_user), db: Session = Depends(get_db)):
    return {"items": me_payload(db, user)["sites"], "next_cursor": None}


Role = Literal["VIEWER", "OPERATOR", "ADMIN"]


class MemberIn(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+$", max_length=200)
    display_name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=10, max_length=200)
    role: Role


class RoleIn(BaseModel):
    role: Role


def member_dict(user: AppUser, role: str) -> dict:
    return {"id": user.id, "email": user.email, "display_name": user.display_name, "role": role,
            "active": user.active}


@router.get("/sites/{site_id}/members")
def members(ctx: Ctx = Admin):
    rows = ctx.db.execute(select(AppUser, UserSiteRole.role).join(UserSiteRole).where(
        UserSiteRole.site_id == ctx.site.id).order_by(AppUser.display_name))
    return {"items": [member_dict(u, r) for u, r in rows], "next_cursor": None}


@router.post("/sites/{site_id}/members", status_code=201)
def add_member(body: MemberIn, ctx: Ctx = Admin):
    email = body.email.strip().lower()
    user = ctx.db.scalar(select(AppUser).where(AppUser.email == email))
    if user and ctx.db.get(UserSiteRole, (user.id, ctx.site.id)):
        raise ApiError(409, "EMAIL_EXISTS", "Email ini sudah terdaftar")
    existing = user is not None
    if not existing:
        user = AppUser(email=email, display_name=body.display_name, password_hash=hasher.hash(body.password))
        ctx.db.add(user)
        ctx.db.flush()
    ctx.db.add(UserSiteRole(user_id=user.id, site_id=ctx.site.id, role=body.role))
    ctx.audit("MEMBER_CREATED", user, role=body.role)
    ctx.db.commit()
    # Akun dari site lain memakai nama dan kata sandinya sendiri; Admin site ini tidak boleh menggantinya.
    return {**member_dict(user, body.role), "existing": existing}


@router.patch("/sites/{site_id}/members/{user_id}")
def change_role(user_id: UUID, body: RoleIn, ctx: Ctx = Admin):
    # Kunci baris admin agar dua admin tidak saling menurunkan peran bersamaan.
    ctx.db.execute(select(UserSiteRole).where(UserSiteRole.site_id == ctx.site.id,
                                              UserSiteRole.role == "ADMIN").with_for_update())
    link = ctx.db.get(UserSiteRole, (user_id, ctx.site.id), populate_existing=True)
    if not link:
        raise ApiError(404, "NOT_FOUND", "Pengguna tidak ditemukan")
    if link.role == "ADMIN" and body.role != "ADMIN":
        admins = ctx.db.scalar(select(func.count()).select_from(UserSiteRole).where(
            UserSiteRole.site_id == ctx.site.id, UserSiteRole.role == "ADMIN"))
        if admins <= 1:
            raise ApiError(409, "LAST_ADMIN", "Site harus memiliki minimal satu Admin")
    old, link.role = link.role, body.role
    user = ctx.db.get(AppUser, user_id)
    ctx.audit("ROLE_CHANGED", user, before=old, after=body.role)
    ctx.db.commit()
    return member_dict(user, body.role)


@router.delete("/sites/{site_id}/members/{user_id}", status_code=204)
def remove_member(user_id: UUID, ctx: Ctx = Admin):
    if user_id == ctx.user.id:
        raise ApiError(409, "SELF_REMOVE", "Anda tidak dapat menghapus akun sendiri. Minta Admin lain")
    # Kunci lalu baca ulang peran sendiri: dua admin yang saling menghapus tidak boleh menyisakan site tanpa Admin.
    ctx.db.execute(select(UserSiteRole).where(UserSiteRole.site_id == ctx.site.id,
                                              UserSiteRole.role == "ADMIN").with_for_update())
    own = ctx.db.get(UserSiteRole, (ctx.user.id, ctx.site.id), populate_existing=True)
    if not own or own.role != "ADMIN":
        raise ApiError(403, "FORBIDDEN", "Tindakan ini membutuhkan peran ADMIN")
    link = ctx.db.get(UserSiteRole, (user_id, ctx.site.id), populate_existing=True)
    if not link:
        raise ApiError(404, "NOT_FOUND", "Pengguna tidak ditemukan")
    user = ctx.db.get(AppUser, user_id)
    ctx.audit("MEMBER_REMOVED", user, name=user.display_name, role=link.role)
    ctx.db.delete(link)
    ctx.db.flush()
    if not ctx.db.scalar(select(func.count()).select_from(UserSiteRole).where(UserSiteRole.user_id == user_id)):
        # Barisnya disimpan karena log tindakan merujuk ke sini; email dilepas agar bisa didaftarkan lagi.
        ctx.db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        user.active, user.email = False, f"dihapus-{user.id}"
    ctx.db.commit()

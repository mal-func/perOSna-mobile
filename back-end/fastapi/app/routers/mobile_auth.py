"""Native-app token authentication. Refresh tokens are rotated and stored hashed server-side."""
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import safe_user
from app.models import RefreshToken, Role, User
from app.responses import success
from app.limiting import limiter, login_rate_key
from app.schemas import LoginRequest
from app.security import (
    hash_refresh_token, new_refresh_token, refresh_expiry,
    sign_access_token, verify_password,
)

router = APIRouter(prefix="/auth/mobile", tags=["mobile authentication"])


class RefreshRequest(BaseModel):
    refresh_token: str = Field(alias="refreshToken", min_length=32, max_length=512)


class LogoutRequest(BaseModel):
    refresh_token: str = Field(alias="refreshToken", min_length=32, max_length=512)


def _credentials(user: User, refresh: str) -> dict:
    return {
        "accessToken": sign_access_token(user.id),
        "refreshToken": refresh,
        "tokenType": "Bearer",
        "user": safe_user(user),
    }


@router.post("/login")
@limiter.limit("10/15minutes", key_func=login_rate_key)
async def mobile_login(
    payload: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(
        select(User)
        .where(User.email == payload.email, User.deleted_at.is_(None))
        .options(selectinload(User.roles).selectinload(Role.permissions))
    )
    if user is None:
        raise HTTPException(401, detail=("UNAUTHORIZED", "Invalid email or password."))
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if user.locked_until and user.locked_until > now:
        raise HTTPException(403, detail=("FORBIDDEN", "This account is temporarily locked."))
    if not verify_password(payload.password, user.password_hash):
        from app.config import settings
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= settings.account_lockout_max_attempts:
            from datetime import timedelta
            user.locked_until = now + timedelta(minutes=settings.account_lockout_duration_minutes)
        await db.commit()
        raise HTTPException(401, detail=("UNAUTHORIZED", "Invalid email or password."))
    user.failed_login_attempts, user.locked_until = 0, None
    refresh = new_refresh_token()
    db.add(RefreshToken(
        id=str(uuid4()), user_id=user.id, token_hash=hash_refresh_token(refresh),
        expires_at=refresh_expiry(), created_by_ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent", "")[:255],
    ))
    await db.commit()
    return success(_credentials(user, refresh))


@router.post("/refresh")
async def mobile_refresh(
    payload: RefreshRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    token = await db.scalar(
        select(RefreshToken)
        .where(RefreshToken.token_hash == hash_refresh_token(payload.refresh_token))
        .with_for_update()
    )
    if token is None:
        raise HTTPException(401, detail=("UNAUTHORIZED", "Invalid refresh token. Sign in again."))
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if token.revoked_at is not None:
        await db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == token.user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await db.commit()
        raise HTTPException(401, detail=("UNAUTHORIZED", "Refresh token reuse detected. Sign in again."))
    if token.expires_at < now:
        raise HTTPException(401, detail=("UNAUTHORIZED", "Refresh token expired. Sign in again."))
    user = await db.scalar(
        select(User).where(User.id == token.user_id, User.deleted_at.is_(None))
        .options(selectinload(User.roles).selectinload(Role.permissions))
    )
    if user is None:
        raise HTTPException(401, detail=("UNAUTHORIZED", "Account is unavailable."))
    refresh = new_refresh_token()
    replacement = RefreshToken(
        id=str(uuid4()), user_id=user.id, token_hash=hash_refresh_token(refresh),
        expires_at=refresh_expiry(), created_by_ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent", "")[:255],
    )
    db.add(replacement)
    await db.flush()
    token.revoked_at, token.replaced_by_token_id = now, replacement.id
    await db.commit()
    return success(_credentials(user, refresh))


@router.post("/logout")
async def mobile_logout(
    payload: LogoutRequest,
    db: AsyncSession = Depends(get_db),
):
    token = await db.scalar(
        select(RefreshToken).where(
            RefreshToken.token_hash == hash_refresh_token(payload.refresh_token)
        )
    )
    if token is not None and token.revoked_at is None:
        token.revoked_at = datetime.now(timezone.utc).replace(tzinfo=None)
        await db.commit()
    return success({"loggedOut": True})

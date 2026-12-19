"""Versioned, idempotent event synchronization for native clients."""
import base64
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models import MemoryNode, MemorySession, User
from app.responses import success
from app.domains.events.models import DomainEvent
from app.domains.events.recorder import record_event
from app.domains.events.schemas import EventCreate

router = APIRouter(prefix="/sync", tags=["sync"])
SYNC_VERSION = 1


class SyncPushRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: int = Field(alias="schemaVersion", ge=1, le=SYNC_VERSION)
    events: list[EventCreate] = Field(min_length=1, max_length=200)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _cursor_encode(event: DomainEvent) -> str:
    raw = f"{_as_utc(event.recorded_at).isoformat()}|{event.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _cursor_decode(value: str | None) -> tuple[datetime, str] | None:
    if not value:
        return None
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)).decode()
        timestamp, event_id = raw.rsplit("|", 1)
        parsed = datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None or parsed.utcoffset() is None or not event_id:
            raise ValueError
        return parsed.astimezone(timezone.utc), event_id
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, detail=("VALIDATION_ERROR", "Invalid sync cursor.")) from None


def _serialize(event: DomainEvent) -> dict[str, Any]:
    return {
        "id": event.id,
        "eventType": event.event_type,
        "entityType": event.entity_type,
        "entityId": event.entity_id,
        "nodeId": event.node_id,
        "sessionId": event.session_id,
        "occurrenceId": event.occurrence_id,
        "occurredAt": _as_utc(event.occurred_at).isoformat(),
        "recordedAt": _as_utc(event.recorded_at).isoformat(),
        "metadata": event.metadata_json or {},
        "idempotencyKey": event.idempotency_key,
    }


@router.post("/push")
async def push_changes(
    payload: SyncPushRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    accepted: list[str] = []
    for item in payload.events:
        if not item.idempotency_key:
            raise HTTPException(400, detail=("VALIDATION_ERROR", "Every synced event requires idempotencyKey."))
        if item.node_id:
            owned_node = await db.scalar(select(MemoryNode.id).where(
                MemoryNode.id == item.node_id, MemoryNode.owner_id == user.id
            ))
            if owned_node is None:
                raise HTTPException(404, detail=("NOT_FOUND", "A referenced memory node is not owned by this account."))
        if item.session_id:
            owned_session = await db.scalar(select(MemorySession.id).where(
                MemorySession.id == item.session_id, MemorySession.owner_id == user.id
            ))
            if owned_session is None:
                raise HTTPException(404, detail=("NOT_FOUND", "A referenced session is not owned by this account."))
        try:
            row = await record_event(
                db, owner_id=user.id, event_type=item.event_type,
                entity_type=item.entity_type, entity_id=item.entity_id,
                occurred_at=item.occurred_at, node_id=item.node_id,
                session_id=item.session_id, occurrence_id=item.occurrence_id,
                metadata=item.metadata, idempotency_key=item.idempotency_key,
            )
        except ValueError as exc:
            raise HTTPException(409, detail=("IDEMPOTENCY_CONFLICT", str(exc))) from None
        accepted.append(row.id)
    await db.commit()
    return success({
        "schemaVersion": SYNC_VERSION,
        "acceptedEventIds": accepted,
        "acceptedCount": len(accepted),
    })


@router.get("/pull")
async def pull_changes(
    cursor: str | None = Query(default=None, max_length=512),
    limit: int = Query(default=200, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    decoded = _cursor_decode(cursor)
    query = select(DomainEvent).where(DomainEvent.owner_id == user.id)
    if decoded:
        timestamp, event_id = decoded
        query = query.where(or_(
            DomainEvent.recorded_at > timestamp,
            and_(DomainEvent.recorded_at == timestamp, DomainEvent.id > event_id),
        ))
    rows = list((await db.scalars(
        query.order_by(DomainEvent.recorded_at.asc(), DomainEvent.id.asc()).limit(limit + 1)
    )).all())
    has_more = len(rows) > limit
    page = rows[:limit]
    next_cursor = _cursor_encode(page[-1]) if page else cursor
    return success({
        "schemaVersion": SYNC_VERSION,
        "events": [_serialize(row) for row in page],
        "nextCursor": next_cursor,
        "hasMore": has_more,
    })

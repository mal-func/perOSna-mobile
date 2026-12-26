"""Versioned, idempotent event synchronization for native clients."""
import base64
from datetime import datetime, timezone
from uuid import uuid4
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models import MemoryNode, MemoryRelationship, MemorySession, User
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



def _naive_utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None) if value.tzinfo else value


async def _apply_entity_change(db: AsyncSession, user: User, item: EventCreate) -> dict[str, Any] | None:
    data = item.metadata or {}
    event_time = _naive_utc(item.occurred_at)
    if item.entity_type == "node" and item.event_type in {"node_created", "node_updated", "node_archived", "node_restored", "inbox_item_processed"}:
        node_id = item.entity_id
        node = await db.scalar(select(MemoryNode).where(MemoryNode.id == node_id))
        if node is not None and node.owner_id != user.id:
            raise HTTPException(404, detail=("NOT_FOUND", "The node is not owned by this account."))
        if node is not None and node.updated_at and node.updated_at > event_time:
            return {"idempotencyKey": item.idempotency_key, "entityType": "node", "entityId": node_id, "reason": "server_version_is_newer", "serverUpdatedAt": node.updated_at.isoformat(), "server": {"nodeType": node.node_type, "title": node.title, "description": node.description, "status": node.status}}
        node_type = data.get("nodeType", node.node_type if node else "thing")
        title = data.get("title", node.title if node else None)
        description = data.get("description", node.description if node else None)
        if not title:
            raise HTTPException(400, detail=("VALIDATION_ERROR", "Node sync event is missing its title."))
        status = data.get("status", "active" if item.event_type in {"node_created", "inbox_item_processed"} else (node.status if node else "active"))
        if item.event_type == "node_archived": status = "archived"
        if item.event_type == "node_restored": status = "active"
        if node is None:
            node = MemoryNode(id=node_id, owner_id=user.id, node_type=node_type, title=title, description=description, properties={}, status=status, created_at=event_time, updated_at=event_time)
            db.add(node)
        else:
            node.node_type, node.title, node.description, node.status, node.updated_at = node_type, title, description, status, event_time
        parent_id = data.get("parentId")
        if parent_id:
            parent = await db.scalar(select(MemoryNode).where(MemoryNode.id == parent_id, MemoryNode.owner_id == user.id))
            if parent is None:
                raise HTTPException(409, detail=("SYNC_DEPENDENCY_MISSING", "The parent node must sync before its child."))
            existing_link = await db.scalar(select(MemoryRelationship.id).where(MemoryRelationship.owner_id == user.id, MemoryRelationship.source_node_id == parent_id, MemoryRelationship.target_node_id == node_id, MemoryRelationship.relationship_type == "contains"))
            if existing_link is None:
                db.add(MemoryRelationship(id=str(uuid4()), owner_id=user.id, source_node_id=parent_id, target_node_id=node_id, relationship_type="contains", properties={}))
        return None
    if item.entity_type == "relationship" and item.event_type in {"relationship_created", "relationship_deleted"}:
        relationship_id = str(data.get("id") or item.entity_id)
        relationship = await db.scalar(select(MemoryRelationship).where(MemoryRelationship.id == relationship_id))
        if item.event_type == "relationship_deleted":
            if relationship is not None:
                if relationship.owner_id != user.id:
                    raise HTTPException(404, detail=("NOT_FOUND", "The relationship is not owned by this account."))
                await db.delete(relationship)
            return None
        source_id, target_id = data.get("sourceId"), data.get("targetId")
        relationship_type = data.get("relationshipType") or "related to"
        owned_source = await db.scalar(select(MemoryNode.id).where(MemoryNode.id == source_id, MemoryNode.owner_id == user.id)) if source_id else None
        owned_target = await db.scalar(select(MemoryNode.id).where(MemoryNode.id == target_id, MemoryNode.owner_id == user.id)) if target_id else None
        if owned_source is None or owned_target is None:
            raise HTTPException(409, detail=("SYNC_DEPENDENCY_MISSING", "Both relationship endpoints must sync before the relationship."))
        if relationship is not None:
            if relationship.owner_id != user.id:
                raise HTTPException(404, detail=("NOT_FOUND", "The relationship is not owned by this account."))
            relationship.source_node_id, relationship.target_node_id = source_id, target_id
            relationship.relationship_type = relationship_type
            relationship.properties = data.get("properties") or {}
        else:
            duplicate = await db.scalar(select(MemoryRelationship).where(MemoryRelationship.owner_id == user.id, MemoryRelationship.source_node_id == source_id, MemoryRelationship.target_node_id == target_id, MemoryRelationship.relationship_type == relationship_type))
            if duplicate is None:
                db.add(MemoryRelationship(id=relationship_id, owner_id=user.id, source_node_id=source_id, target_node_id=target_id, relationship_type=relationship_type, properties=data.get("properties") or {}))
        return None
    return None


@router.post("/push")
async def push_changes(
    payload: SyncPushRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    accepted: list[str] = []
    conflicts: list[dict[str, Any]] = []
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
        conflict = await _apply_entity_change(db, user, item)
        if conflict:
            conflicts.append(conflict)
        accepted.append(row.id)
    await db.commit()
    return success({
        "schemaVersion": SYNC_VERSION,
        "acceptedEventIds": accepted,
        "acceptedCount": len(accepted),
        "conflicts": conflicts,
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

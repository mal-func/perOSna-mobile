import asyncio
import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import Base, get_db
from app.dependencies import get_current_user
import app.models  # noqa: F401 - register shared FK targets
from app.domains.tracking import service
from app.domains.tracking.models import TrackingSegment, TrackingSessionState, UserTrackingState
from app.domains.tracking.schemas import SessionStart
from app.models import MemorySession, User


pytestmark = pytest.mark.skipif(
    os.getenv("GITHUB_ACTIONS") != "true",
    reason="Requires the MySQL 8 service provisioned by GitHub Actions",
)


@pytest.mark.asyncio
async def test_mysql8_serializes_concurrent_tracking_start_requests(recorded_domain_events):
    """Concurrent requests for one user serialize and initialize state exactly once."""
    engine = create_async_engine(
        "mysql+asyncmy://cdis:cdis_dev_password@127.0.0.1:3306/cdis?allow_public_key_retrieval=true",
        pool_size=5,
    )
    user_id = str(uuid4())
    active_critical_sections = 0
    max_critical_sections = 0
    original_lock_user = service._lock_user

    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)

        factory = async_sessionmaker(engine, expire_on_commit=False)
        async with factory() as db:
            isolation = await db.scalar(text("SELECT @@transaction_isolation"))
            assert isolation.upper().replace("_", "-") == "REPEATABLE-READ"
            db.add(
                User(
                    id=user_id,
                    email=f"{user_id}@example.test",
                    name="MySQL tracking concurrency",
                    password_hash="not-used",
                )
            )
            await db.commit()

        async def observed_lock_user(db, owner_id, now):
            nonlocal active_critical_sections, max_critical_sections
            state = await original_lock_user(db, owner_id, now)
            active_critical_sections += 1
            max_critical_sections = max(
                max_critical_sections, active_critical_sections
            )
            try:
                # Hold the transaction after acquiring the user lock so the second
                # request must contend with it rather than running sequentially by luck.
                await asyncio.sleep(0.1)
            finally:
                active_critical_sections -= 1
            return state

        service._lock_user = observed_lock_user
        user = SimpleNamespace(id=user_id)

        async def request(title, read_existing_state=False, idempotency_key=None):
            async with factory() as db:
                # Match get_current_user: authentication performs a normal read
                # before the tracking service takes its user-level row lock.
                await db.get(User, user_id)
                if read_existing_state:
                    # Also exercise a stale identity-map copy under REPEATABLE READ.
                    await db.get(UserTrackingState, user_id)
                return await service.start_session(
                    db,
                    user,
                    SessionStart(mode="focus", title=title),
                    datetime.now(timezone.utc),
                    idempotency_key=idempotency_key,
                )

        first_sessions = await asyncio.gather(
            request("Concurrent request A"),
            request("Concurrent request B"),
        )
        second_sessions = await asyncio.gather(
            request("Concurrent request C", read_existing_state=True),
            request("Concurrent request D", read_existing_state=True),
        )
        session_ids = first_sessions + second_sessions
        duplicate_ids = await asyncio.gather(
            request("Same idempotent request A", idempotency_key="same-start"),
            request("Same idempotent request B", idempotency_key="same-start"),
        )
        assert duplicate_ids[0] == duplicate_ids[1]

        async def pause_same_session():
            async with factory() as db:
                await db.get(User, user_id)
                return await service.transition(
                    db, user, duplicate_ids[0], "pause",
                    at=datetime.now(timezone.utc) + timedelta(minutes=1),
                    idempotency_key="same-pause",
                )

        await asyncio.gather(pause_same_session(), pause_same_session())

        async with factory() as db:
            state_count = await db.scalar(
                select(func.count())
                .select_from(UserTrackingState)
                .where(UserTrackingState.user_id == user_id)
            )
            session_count = await db.scalar(
                select(func.count())
                .select_from(MemorySession)
                .where(MemorySession.owner_id == user_id)
            )
            projection_count = await db.scalar(
                select(func.count())
                .select_from(TrackingSessionState)
                .where(TrackingSessionState.owner_id == user_id)
            )
            state = await db.get(UserTrackingState, user_id)
            paused_projection = await db.get(TrackingSessionState, duplicate_ids[0])
            paused_segments = list((await db.scalars(
                select(TrackingSegment).where(
                    TrackingSegment.session_id == duplicate_ids[0]
                )
            )).all())

        assert len(set(session_ids)) == 4
        assert state_count == 1
        assert session_count == 5
        assert projection_count == 5
        assert state is not None
        assert state.revision == 6
        assert paused_projection is not None
        assert paused_projection.status == "paused"
        assert len(paused_segments) == 1
        assert paused_segments[0].ended_at is not None
        assert sum(event.event_type == "session_started" for event in recorded_domain_events) == 5
        assert sum(event.event_type == "session_paused" for event in recorded_domain_events) == 1
        assert max_critical_sections == 1
    finally:
        service._lock_user = original_lock_user
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.drop_all)
        await engine.dispose()



@pytest.mark.asyncio
async def test_mysql_api_recovers_active_session_after_app_and_engine_restart():
    """A fresh FastAPI app/engine must recover an open session from MySQL."""
    first_engine = create_async_engine(
        "mysql+asyncmy://cdis:cdis_dev_password@127.0.0.1:3306/cdis?allow_public_key_retrieval=true",
        pool_size=5,
    )
    owner_id = str(uuid4())
    started_at = datetime.now(timezone.utc) - timedelta(minutes=8)
    session_id = None
    second_engine = None
    try:
        async with first_engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        first_factory = async_sessionmaker(first_engine, expire_on_commit=False)
        async with first_factory() as db:
            user = User(
                id=owner_id, email=f"{owner_id}@example.test",
                name="MySQL API restart recovery", password_hash="unused",
            )
            db.add(user)
            await db.commit()
            session_id = await service.start_session(
                db, user, SessionStart(mode="focus", title="Survives API restart"),
                started_at,
            )
        await first_engine.dispose()

        # Recreate both the connection pool and the ASGI application. This checks
        # persistence/recovery through the actual HTTP route on the production DB
        # dialect, not only a fresh SQLAlchemy session against SQLite.
        second_engine = create_async_engine(
            "mysql+asyncmy://cdis:cdis_dev_password@127.0.0.1:3306/cdis?allow_public_key_retrieval=true",
            pool_size=5,
        )
        second_factory = async_sessionmaker(second_engine, expire_on_commit=False)
        app = FastAPI()
        from app.domains.tracking.router import router as tracking_router
        app.include_router(tracking_router)

        async def override_db():
            async with second_factory() as db:
                yield db

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=owner_id)

        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://tracking.test"
        ) as client:
            response = await client.get("/tracking/state")
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["success"] is True
        recovered = next(
            item for item in body["data"]["sessions"] if item["id"] == session_id
        )
        assert recovered["status"] == "focus"
        assert recovered["endedAt"] is None
        assert recovered["currentStateElapsedSeconds"] >= 7 * 60
        assert body["data"]["serverNow"]
        assert len(recovered["segments"]) == 1
        assert recovered["segments"][0]["sessionId"] == session_id
        assert recovered["segments"][0]["mode"] == "focus"
        assert recovered["segments"][0]["endedAt"] is None

        await second_engine.dispose()
        second_engine = None
    finally:
        if second_engine is not None:
            await second_engine.dispose()
        await first_engine.dispose()
        # This test creates the complete ORM schema in the shared disposable
        # MySQL service so it can exercise the API after recreating its engine.
        # Drop that schema afterwards: the following CI migration step must start
        # from an empty database, not a test-created schema with no Alembic stamp.
        cleanup_engine = create_async_engine(
            "mysql+asyncmy://cdis:cdis_dev_password@127.0.0.1:3306/cdis?allow_public_key_retrieval=true",
            pool_size=2,
        )
        try:
            async with cleanup_engine.begin() as connection:
                await connection.run_sync(Base.metadata.drop_all)
        finally:
            await cleanup_engine.dispose()

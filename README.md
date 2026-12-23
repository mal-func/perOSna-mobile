# PerOSna

PerOSna is a continuity system for activities, pursuits, knowledge and personal history. It combines a React web client and FastAPI backend with an offline-first Android application.

## Repository layout

- `front-end/react/` — existing React web application.
- `back-end/fastapi/` — FastAPI service and future synchronization API.
- `mobile/` — Expo / React Native Android application.
- `packages/domain/` — platform-independent TypeScript domain logic.
- `docs/architecture/` — architecture decisions, mobile SRS and implementation audit.
- `deployment/` — Docker Compose and deployment configuration.

## Mobile app: offline-only milestone

The current delivery target is a dependable single-device Android app. SQLite on the phone is authoritative; account setup, hosted services and network access are not required for core use. Synchronization is deliberately deferred.

**Current branch:** `mobile/offline-first`  
**Status reviewed:** 2026-12-23  
**Reviewed head:** [39ce7bbc](https://github.com/mal-func/perOSna-mobile/commit/39ce7bbc376015f921562e85b66960d8884bda20)

The latest push and pull-request CI runs both pass. The mobile workflow completed schema/migration verification (SQLite v1–v8), offline-boundary checks, shared-domain tests and typechecking, mobile typechecking and persistence tests, Expo checks, native Android project generation, standalone APK assembly, and the airplane-mode Android emulator smoke test. The smoke test covers basic local creation, tracking entry, Inbox capture and persistence after app relaunch; it is not a substitute for the full acceptance plan or physical-device testing.

- [Mobile app guide, feature inventory, verification and remaining work](mobile/README.md)
- [Offline-first architecture](docs/architecture/mobile-offline-first.md)
- [Mobile SRS and acceptance plan](docs/architecture/mobile-offline-srs.md)
- [Offline implementation audit](docs/architecture/mobile-offline-audit.md)
- [Mobile CI push run](https://github.com/mal-func/perOSna-mobile/actions/runs/51271770349)
- [Mobile CI pull-request run](https://github.com/mal-func/perOSna-mobile/actions/runs/51271777580)
- [Pull request #1](https://github.com/mal-func/perOSna-mobile/pull/1)

### What remains before the offline app is release-ready

1. Validate the complete app on a physical Android phone: notification delivery, permission denial/re-enable, reboot/rescheduling, app lifecycle, and native file sharing/document picker.
2. Exercise full backup/restore round trips on-device, including wrong passphrase, malformed/tampered files, restore into a fresh install, merge into an existing install, and recovery after interruption.
3. Complete the broader Android acceptance scenarios in the SRS, including tracking across process/device restarts, recurrence/timezone edge cases, historical corrections, hierarchy integrity, search and contextual resumption.
4. Complete the remaining product workflows listed in [mobile/README.md](mobile/README.md), especially richer resumption, search filters, relationship/graph exploration and task management.
5. Produce a properly signed production APK/AAB and verify clean install and upgrade/migration behaviour. CI currently produces a test APK signed with the debug key; it is not a distributable release.

The app is suitable for controlled emulator testing now that CI passes, but should not yet be treated as the only trusted store for important personal data. Make and independently verify encrypted backups during testing.

### Future synchronization

Do not enable or depend on the existing sync adapters for the offline-only milestone. The current adapter code is a starting point, not a complete sync implementation: it applies only a subset of node and relationship events. A future sync phase must cover every entity family, transactional application, idempotency, ordered tracking/correction history and domain-specific conflict handling while keeping all local reads and writes independent of the server.

## Existing web application

The web client and FastAPI service remain in the repository and are checked by the regular CI workflow. Their existing Docker/deployment documentation remains under `deployment/`, `front-end/react/` and `back-end/fastapi/`.

For local mobile development, from the repository root:

```bash
npm install
npm run mobile:start
```

For Android development:

```bash
npm run mobile:android
```

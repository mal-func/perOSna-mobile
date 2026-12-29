# PerOSna

PerOSna is a continuity system for activities, pursuits, knowledge and personal history. This repository currently contains the offline-first Android client, shared TypeScript domain logic, and retained web/backend code for future integration.

## Repository layout

- `mobile/` — Expo / React Native Android application.
- `packages/domain/` — platform-independent TypeScript domain logic used by the mobile app.
- `docs/reference/perosna-mobile-redesign-spec.md` — the owner's later redesign specification.
- `docs/reference/perosna-webapp-srs-v3.md` — original web-app Software Requirements Document, version 3.0.
- `docs/architecture/` — mobile architecture, acceptance plan and SRS alignment.
- `front-end/react/`, `back-end/fastapi/`, `deployment/` — retained web/backend/deployment sources; not part of the offline mobile verification pipeline.

## Mobile app: offline-only milestone

The delivery target is a dependable single-device Android app. SQLite on the phone is authoritative; account setup, hosted services and network access are not required for core use. Synchronization is deliberately deferred.

**Working branch:** `mobile/offline-first`  
**Current implementation:** three primary levels (life area → activity → action), seven one-time starter life areas, cascading logical deletion with preserved history, four destinations (Home, Explore, Timeline, Resources), one NOW-centred time axis, a day-by-day history on every item, a sleep timer, connections and search from any item, reports for any dates, a resource ledger with idle time, items shared between actions, manual metrics, people on actions, local schedules and reminders, concurrent tracking, restore of deleted items, dark and light themes, local history, and encrypted backup/restore.

- [Mobile app guide, verification and remaining work](mobile/README.md)
- [Original web-app SRS v3.0](docs/reference/perosna-webapp-srs-v3.md)
- [Product and implementation specification for the redesign](docs/reference/perosna-mobile-redesign-spec.md)
- [Owner feedback on visual design and interaction, 2026-12-26](docs/reference/perosna-mobile-feedback-2026-12-26.md)
- [Mobile/web SRS alignment and remaining mismatches](docs/architecture/mobile-web-srd-alignment.md)
- [Offline-first architecture](docs/architecture/mobile-offline-first.md)
- [Mobile offline acceptance SRS](docs/architecture/mobile-offline-srs.md) — includes starter categories and deletion/history semantics.
- [Offline implementation audit](docs/architecture/mobile-offline-audit.md)
- [Pull request #1](https://github.com/mal-func/perOSna-mobile/pull/1)

### Verification scope

The dedicated `Mobile checks` workflow is the CI pipeline for this repository's active mobile branch. It runs shared-domain tests, mobile typechecking and tests, SQLite migration/offline-boundary checks, Expo validation, Android project generation, APK assembly, and airplane-mode emulator flows. See the [mobile guide](mobile/README.md#install-the-test-apk-on-a-phone) for the latest result and how to install the test APK.

The unrelated React web, FastAPI, MySQL and browser integration jobs have been removed from the mobile repository's automatic CI. Their source code remains in the repository, but it is not a gate for the offline Android app.

### What remains before the offline app is release-ready

1. Complete physical Android device validation: app lifecycle, notification delivery and actions, permission denial/re-enable, reboot/rescheduling, and native file sharing/document picker.
2. Exercise backup/restore round trips on-device, including wrong passphrase, malformed/tampered files, fresh-install restore, merge restore, and interrupted recovery.
3. Complete native acceptance scenarios for tracking through process death, recurrence/timezone edge cases, historical corrections, hierarchy integrity, search and contextual resumption.
4. Close the product mismatches listed in [mobile/web SRS alignment](docs/architecture/mobile-web-srd-alignment.md).
5. Produce a properly signed production APK/AAB and verify clean installation and upgrade/migration behaviour. CI's APK is a test artifact, not a distributable release.

Do not treat the app as the only trusted store for important personal data until the physical-device and backup/restore gates pass. Keep independently verified encrypted backups during testing.

## Future synchronization

Do not enable or depend on the existing sync adapters for the offline-only milestone. The current adapter code is a starting point, not a complete sync implementation. A future sync phase must cover every entity family, transactional application, idempotency, ordered tracking/correction history and domain-specific conflict handling while keeping all local reads and writes independent of the server.

## Retained web application

The web client, FastAPI service and deployment files remain available as future integration/reference code. They are not tested by the mobile workflow. Run their own CI in the web application repository or a separately maintained web/backend pipeline.

## Local mobile development

From the repository root:

```bash
npm install
npm run mobile:start
```

For Android development:

```bash
npm run mobile:android
```

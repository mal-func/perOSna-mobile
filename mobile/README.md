# PerOSna Mobile

Expo / React Native application for Android-first, offline-first use.

## Requirements

- Node.js 22.13 or newer
- npm
- Android Studio / Android SDK for a local Android emulator, or an Android device with Expo Go

## Install and run

From the repository root:

```bash
npm install
npm run mobile:start
```

Press `a` in the Expo CLI to open an Android emulator, or scan the QR code with a compatible Expo Go app.

If the installed Expo Go version does not match the SDK in this project, use a development build or install a matching Expo Go version. Before a native build, run:

```bash
cd mobile
npx expo install --fix
npx expo-doctor
```

## Current vertical slice

- Local SQLite database and versioned initial schema.
- Hierarchy creation for Life Areas and Activities.
- Local Focus and Background session creation.
- Concurrent sessions, pause, resume, mode transitions in the shared domain engine.
- Local session history and inbox capture.
- Domain events and a pending change log are written in the same SQLite transaction as local mutations.

The current UI is an implementation baseline, not a production release. Planning/recurrence editing, reminders, correction workflows, export/restore, account management, sync and comprehensive native lifecycle testing remain to be implemented.

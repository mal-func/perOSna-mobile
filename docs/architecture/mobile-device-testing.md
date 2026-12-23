# Testing on a real Android phone

## Install
1. Open the latest successful **Mobile checks** run for `mobile/offline-first` under the repository's Actions tab (sign in to GitHub).
2. Download the artifact `perosna-android-test-arm64-x86_64` and unzip it to get `app-release.apk`.
3. Open the APK on the phone and allow installing from that source.

This build is signed with a public debug key. Use test data only. A build signed with your own key cannot be installed over it: export a backup, uninstall, install, restore.

## Checklist
Record the phone model and Android version, then pass or fail for each.

- [ ] Airplane mode on, first launch works
- [ ] Create a life area, activity and task; force-stop; reopen; all present
- [ ] Start a focus and a background session, leave for 10 minutes, restart the phone; times are right
- [ ] Set the "still active" threshold to 30 minutes and confirm the prompt appears
- [ ] Correct a session's start and end in Timeline
- [ ] Notifications: allow, receive, tap, snooze, dismiss; deny and then re-allow
- [ ] A scheduled reminder still arrives after a phone restart
- [ ] Export a backup, verify it, uninstall, reinstall, restore
- [ ] Wrong passphrase and an edited backup file are both rejected
- [ ] Attach a file to a resource and open it
- [ ] Text is readable and no button is hidden behind the keyboard or tab bar

## Using your own signing key
Create it once and keep it (and its passwords) somewhere safe outside the repository:

```bash
keytool -genkeypair -v -keystore perosna-release.keystore -alias perosna -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 perosna-release.keystore
```

Add repository secrets `PEROSNA_KEYSTORE_BASE64`, `PEROSNA_KEYSTORE_PASSWORD`, `PEROSNA_KEY_ALIAS` and `PEROSNA_KEY_PASSWORD`. Losing the key means future updates cannot be installed over the app.

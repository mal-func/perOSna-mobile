# Testing on a real Android phone

## Install
1. Open the latest successful **Mobile checks** run for `mobile/offline-first` under the repository's Actions tab (sign in to GitHub).
2. Download the artifact `perosna-android-test-arm64-x86_64` and unzip it to get `app-release.apk`.
3. Open the APK on the phone and allow installing from that source.

This build is signed with a public debug key. Use test data only. A build signed with your own key cannot be installed over it: export a backup, uninstall, install, restore.

## Checklist
Record the phone model and Android version, then pass or fail for each.

- [ ] Airplane mode on, first launch works
- [ ] If you had data in the previous build, install over it: nothing is missing and it sits under life area, activity and action
- [ ] Create a life area, activity and action; force-stop; reopen; all present
- [ ] The four tabs show icons and sit above the phone's navigation bar
- [ ] Typing in any lower text box keeps it visible above the keyboard
- [ ] Schedule an action with the date and time pickers; it shows on Home and in Calendar; reschedule it
- [ ] A reminder shows Start and Snooze; each does what it says, with the app both open and closed
- [ ] Plan a period with target hours; it covers those days in Calendar and the item page compares it with tracked time
- [ ] "This and future" on a repeating action changes later dates only
- [ ] Pinch on the connections graph zooms it
- [ ] Timeline opens at NOW, scrolls both ways, zooms, and Now returns to it
- [ ] "Return to something" swipes one card at a time and Start/Resume works
- [ ] Set a Money opening balance, spend, reverse the entry; the balance is right
- [ ] Create an item in one action, add it to another; it is one item
- [ ] Record a metric and see its trend
- [ ] Resources shows idle time for today; it grows while nothing is running and stops while something is
- [ ] Quick capture from Home and from inside an activity lands where the sheet says it will
- [ ] Add a person and a money amount to two actions; they show as related, and Resources totals match
- [ ] Start a focus and a background session, leave for 10 minutes, restart the phone; times are right
- [ ] Set the "still active" threshold to 30 minutes and confirm the prompt appears
- [ ] Correct a session's start and end in Timeline
- [ ] Notifications: allow, receive, tap, snooze, dismiss; deny and then re-allow
- [ ] A scheduled reminder still arrives after a phone restart
- [ ] Export a backup, verify it, uninstall, reinstall, restore
- [ ] Wrong passphrase and an edited backup file are both rejected
- [ ] Attach a file to a note and open it
- [ ] Text is readable and no button is hidden behind the keyboard or tab bar

## Using your own signing key
Create it once and keep it (and its passwords) somewhere safe outside the repository:

```bash
keytool -genkeypair -v -keystore perosna-release.keystore -alias perosna -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 perosna-release.keystore
```

Add repository secrets `PEROSNA_KEYSTORE_BASE64`, `PEROSNA_KEYSTORE_PASSWORD`, `PEROSNA_KEY_ALIAS` and `PEROSNA_KEY_PASSWORD`. Losing the key means future updates cannot be installed over the app.

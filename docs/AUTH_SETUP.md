# Authentication setup

You can try the demo and prepare local files without accounts. For live sends, configure your own Google Drive and Gmail access. Only producers who want automatic file retrieval need the optional BeatStars integration.

Run [first-time setup](FIRST_DELIVERY.md) once per new library. Under the [private home](STORAGE.md), populate `credentials/.env.local` using the names in [the example](../.env.example). Credential files must be owned by the current user, have mode `0600` and be regular files without symbolic or hard links. Process environment variables take precedence. Keep tokens, signed URLs, MFA codes and passwords out of chat, command output and source control.

## Offline diagnosis

```sh
./bin/beat-send doctor --json
./bin/beat-send auth status --json
```

Both report Keychain item presence without requesting values, Drive metadata, local tools, templates and store checks. The Gmail booleans indicate exported variable names only. `envFilePresent` reports whether the settings file exists. Offline checks leave its contents unread. An explicitly requested `--live` probes Drive account identity, Gmail SMTP verification and BeatStars refresh. This can rotate local credentials. It does not send mail, upload files or change sharing.

## Google Drive

Use your own Google Cloud project, enable the Drive API and [create an OAuth client](https://developers.google.com/workspace/guides/create-credentials#oauth-client-id) with a redirect URI matching the callback below. Configure consent for your account. For a new connection, set `GOOGLE_DRIVE_USER`, `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` privately. Configure the loopback callback `http://localhost:18080/oauth/callback`. Use the exact account, client ID and app name shown in the reviewed consent configuration.

Once the three settings are present, `--use-existing` can use them for the first connection or a renewal. Review the first command’s output before running the second.

```sh
./bin/beat-send auth drive-reconnect plan --use-existing --json
./bin/beat-send auth drive-reconnect reconnect --use-existing
```

Settings take precedence over saved `credentials/drive-oauth.json` fields for the account, client ID and secret. Conflicting accounts or client IDs stop reconnect. Omit `--account` and `--client-id` in this mode. Override the profile’s `driveAppName` label with `--app-name` if needed. Only an operator-approved `reconnect --use-existing` may add `--confirm` to skip typing `AUTHORIZE`. The plan still prints and Google consent still opens in the macOS browser.

If the inspector reports `testing: true`, the returned refresh lifetime is eight days or less. A seven-day grant is consistent with Testing mode. In Google Cloud Console, open Google Auth Platform → Audience for that client’s project. If appropriate for the app, change the publishing status from **Testing** to **In Production**. Complete any Google requirements and reconnect to obtain a new grant. A missing lifetime alone does not establish the publishing status.

```sh
./bin/beat-send auth drive-reconnect plan --account "$account" --client-id "$client_id" --app-name "$app_name" --json
```

This explicit plan needs no saved credentials. Review its account, client ID, app name, file location and single `https://www.googleapis.com/auth/drive.file` scope. Only after approval, run the same parameters interactively.

```sh
./bin/beat-send auth drive-reconnect reconnect --account "$account" --client-id "$client_id" --app-name "$app_name" --json
```

Type `AUTHORIZE` at the local prompt only after confirming the plan. Check the app name and account yourself on the Google screen. Cancel if either differs. The callback verifies state and uses PKCE S256. BeatSend checks the exact scope and Drive account, detects concurrent changes, backs up the prior credential file privately, and replaces it atomically. It leaves existing grants intact. Protect backups like credentials. Requests reuse access tokens until the last five minutes of validity.

## BeatStars (optional)

If you do not have approved Studio OAuth client access, supply local files. For an existing connection, run `./bin/beat-send auth status --live --json` to check refresh, then `./bin/beat-send catalog list --source beatstars --json` to verify Studio inventory access. A successful refresh needs no password login. The CLI runs the compiled adapter, so rebuild with `npm run build` after changing source. Keep the BeatSend client identifier and explicit form and JSON content types on API requests. Signed file downloads use separate requests without API credentials.

If `auth status --live --json` reports `liveErrors.beatstars` as `BEATSTARS_ACCESS_DENIED`, the service returned HTTP 403 without a recognized MFA or expired-grant response. Leave saved credentials intact and check integration access before retrying. For an order, use [BeatStars Studio downloads](https://help.beatstars.com/hc/en-us/articles/18048237802267-How-do-I-Download-my-own-Uploaded-Beats) and supply all assets listed by `delivery plan` to `delivery prepare` with `--wav` and, when required, `--stems`. This skips the Studio API and keeps the draft approval requirement.

Supply the approved Studio OAuth client through `BEATSTARS_CLIENT_ID` and `BEATSTARS_CLIENT_SECRET`. Missing values fall back individually to the string fields `clientId` and `clientSecret` in `credentials/beatstars-client.json`. Create it privately with mode `0600`. Offline `beatstars.clientFilePresent` reports existence only. Run setup locally for a new username and password. Setup only saves credentials. Login explicitly requests tokens.

```sh
./bin/beat-send auth beatstars-setup
./bin/beat-send auth beatstars-login
```

Enter MFA codes only at the hidden prompt. The CLI rejects codes in arguments. The private profile selects a dedicated macOS Keychain service. A structured token item holds expiry and refresh information. Legacy separate items are fallback inputs. An expired or rejected refresh requires explicit login. Neither catalog retrieval nor delivery starts a password flow.

## Gmail

Enable two-step verification for the sending account. Generate a [Gmail App Password](https://support.google.com/accounts/answer/185833) if the account permits it. Store the full sender mailbox in `GMAIL_USER` and the App Password in `GMAIL_APP_PASSWORD`. The primary account password is unnecessary. The SMTP envelope has one recipient. If submission is interrupted after it starts, reconcile the saved Message-ID before any retry.

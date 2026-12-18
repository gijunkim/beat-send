# Storage and recovery

The default private home is `~/Library/Application Support/BeatSend`. Keep it outside the checkout. Restore it from an encrypted backup when changing Macs. Git alone cannot restore past purchases, approvals, counters or working licenses. Keep directories at mode `0700` and files at `0600`. Store untouched contract originals in `originals/` and use the [working template format](../templates/licenses/README.md) in `licenses/`. The CLI never reads the originals.

Set overrides in the process environment before launching the CLI. Relative overrides resolve from the installation. Use a dedicated `BEATSEND_HOME` for a separate library. A custom home defaults to its own `cache/` directory. Each new library gets its own Keychain service. Exported account settings still take precedence across libraries. Clear unrelated settings before switching producers. Tests use fake services.

| Override | Default |
| --- | --- |
| BEATSEND_HOME | `~/Library/Application Support/BeatSend` |
| BEATSEND_DATA_DIR | `<home>/records/` |
| BEATSEND_ENV_PATH | `<home>/credentials/.env.local` |
| BEATSEND_TEMPLATES_DIR | `<home>/licenses/` |
| BEATSEND_FONT_PATH | `templates/fonts/NotoSansKR.ttf` |
| BEATSEND_CACHE_DIR | `~/Library/Caches/BeatSend` |

Drive credentials, private reconnect backups and the BeatStars client live under `<home>/credentials/`. A legacy explicit `BEATSEND_DATA_DIR` selects a flat directory for both records and credentials, including the default settings file. Prefer `BEATSEND_HOME` for a separated layout. Never put real overrides inside the checkout.

`doctor --json` reports whether the Noto Sans KR file is readable as `koreanFont`. Each PDF conversion stages the font in a temporary LibreOffice profile.

## Upgrading an existing library

Back up the private home first, including `records/producer.json` and the separate credential files. Keep the current records and Keychain service. Never use `init` to recover an old library. Run `./bin/beat-send doctor --json` after updating.

If you are upgrading from a pre-profile build, create only the missing `records/producer.json` as a private file (mode `0600`). Use your existing producer name, language, currency, Drive consent label and exact Keychain service name. Carry over only the summaries that match your contracts. See the [profile format](FIRST_DELIVERY.md#your-studio-profile). Re-prepare outstanding unsent drafts and review them again after upgrading. Check the ledger and sent mail before acting on any uncertain order.

## Recovering an order

Use `./bin/beat-send delivery status --draft "$id" --json` to check the recorded order. A changed profile or template can yield `stale: true` while an earlier send receipt remains valid. Never resend a completed purchase.

Retain the original stores. The CLI expects the v1 receipt ledger with `schemaVersion: 1` and `receipts`, history with `deliveries`, catalog with `beats`, and `counters` keyed by WV, TR and UL. Missing or malformed safety records block delivery. Never initialize blank stores over existing orders. Drafts contain private customer data and copies of the approved assets. Download cache pruning leaves drafts intact. Downloads are capped at 2 GiB each and the cache retains up to 8 GiB for 30 days by default.

```sh
./bin/beat-send cache prune --max-age-days 30 --dry-run --json
```

- `failed_pre_send` permits a retry of the same purchase after correcting the cause. A published file or a reserved invoice may already exist. Invoice gaps are possible.
- `claimed`, `sending`, `uncertain`, a stale lock, conflicting identity or ambiguous history require reconciliation. Check the recorded Message-ID against sent mail before any recovery. Never bypass the ledger with a new order ID.
- `sent` or `sent_verified` blocks duplicates. `HISTORY_REPAIR_REQUIRED` after SMTP acceptance means the receipt is authoritative. Repair the local records without resending.
- Machine output is one JSON object on stdout. Failures have `ok: false`, `code` and `message` and exit nonzero. Treat `emailSubmitted: true` as SMTP acceptance, independent of history repair or eventual inbox delivery.

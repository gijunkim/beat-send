# Your first delivery

Start with the [offline demo](../README.md#try-the-demo). For a real order you need the purchase reference, one buyer’s name and mailbox, the beat files and your license agreement. Live sending uses Gmail and Google Drive. The supported live setup is macOS.

## Your studio profile

Run this once for a new library. Replace the sample name and handle with yours. Leave out `--instagram` to omit the social link.

```sh
./bin/beat-send init --name "Mira Vale" --instagram miravale --currency USD --language en
./bin/beat-send doctor --json
```

Setup prints the paths to your private profile and settings file. It refuses to overwrite an existing home. If you already use BeatSend, see [upgrading an existing library](STORAGE.md#upgrading-an-existing-library).

- In `doctor`, check `initialized` and all `stores` flags. Absent accounts, templates and rendering tools are expected for a new library using local files and a PDF.
- Email language is `en` or `ko`. Currencies are `USD`, `EUR`, `GBP`, `CAD`, `AUD`, `JPY` and `KRW`. Enter a number without a currency symbol or commas. JPY and KRW take whole amounts. Others allow up to two decimal places.
- Edit `records/producer.json` privately to update your settings. Keep file mode `0600`. Leave `keychainService` unchanged to keep your BeatStars connection. Set `driveAppName` to the consent label you expect from Google. Credentials belong in the [private settings file](AUTH_SETUP.md).
- An empty `terms` object adds no usage claims. For optional email summaries use the exact tier name as the key and a list of plain-text lines as the value. Use only terms that match your agreement. Profile changes require new drafts.

A sample profile is shown below. Preserve the service name generated for your own library.

```json
{
  "name": "Mira Vale",
  "language": "en",
  "currency": "USD",
  "instagram": "miravale",
  "keychainService": "beatsend-example-only",
  "driveAppName": "BeatSend",
  "terms": {}
}
```

## Prepare locally

From the project directory, adapt the [WAV example](../README.md#deliver-your-first-beat) or try a stems order. Use a unique, verified purchase reference and reuse it on every retry. Avoid putting buyer data into shared shell histories.

```sh
./bin/beat-send delivery prepare \
  --order-id "STORE-1043" --type TRACKOUT --beat "Blue Hour" \
  --email alex@example.invalid --name "Alex Rivera" --price 99.50 \
  --wav "./Blue Hour.wav" --stems "./Blue Hour Stems.zip" \
  --license-pdf "./Alex Rivera License.pdf" \
  --message "Thanks for the support. Send me the track when it drops!" --json
```

- Supply all required files to stay offline. Missing audio or stems trigger a BeatStars lookup. WAV orders reject stems.
- Use a finished PDF up to 15 MiB. The draft stores a private copy. Replacing the original later will leave that copy unchanged. Prepare again to use a different PDF.
- Omit `--license-pdf` only if you configured a [private DOCX template](../templates/licenses/README.md), `/usr/bin/python3` with `python-docx`, and LibreOffice. A generated preview uses a provisional number. At send time the renderer uses the reserved invoice number for templates with an invoice field.
- Open `previewHtmlPath` in your browser. [Check the license](CONTRACT_AUDIT.md), recipient, beat and email. The preview links to the local files. Live email substitutes the Drive links and final invoice reference.

## Approve and send

[Connect Google Drive and Gmail](AUTH_SETUP.md) before live delivery. Review the audience for each link. **Anyone with the file link can access the audio.** The PDF travels as an attachment.

Copy the approval command from the preview, or use the returned `draftId` and `approvalDigest` in the example below. Keep the same terminal open for the next commands.

```sh
id="REPLACE_WITH_DRAFT_ID"
digest="REPLACE_WITH_APPROVAL_DIGEST"
./bin/beat-send delivery approve --draft "$id" --digest "$digest" --confirm --json
./bin/beat-send delivery send --draft "$id" --dry-run --json
```

Look for `approved: true` and `emailSubmitted: false` in JSON mode. A dry run checks local eligibility and integrity. It leaves invoices, sharing and provider accounts untouched.

**Only when ready to deliver**, run the live command once.

```sh
./bin/beat-send delivery send --draft "$id" --json
./bin/beat-send delivery status --draft "$id" --json
```

A live send reserves an invoice, verifies staged file hashes, grants link access and submits the email. If submission is interrupted, check status and [recover the order](STORAGE.md#recovering-an-order) before retrying. Never change an order ID to get past a duplicate warning.

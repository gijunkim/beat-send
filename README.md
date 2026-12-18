<p align="center">
  <img src="docs/assets/beatsend.png" width="96" height="96" alt="BeatSend logo">
</p>

<h1 align="center">BeatSend</h1>

<p align="center"><strong>From a paid order to a beat in your buyer’s inbox.</strong></p>

<p align="center">
  Play the WAV, check the license, and read the email before you send.<br>
  A local delivery tool for independent producers on macOS.
</p>

<p align="center">
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="docs/FIRST_DELIVERY.md">Your first delivery</a> ·
  <a href="docs/AUTH_SETUP.md">Connect accounts</a> ·
  <a href="docs/STORAGE.md">Privacy and recovery</a>
</p>

![BeatSend reviewing the sample beat Night Drive, its $49 WAV order, customer email and license PDF](docs/assets/review.png)

## Try the demo

From the project folder, use Node.js 22 or newer and npm.

```sh
npm ci
npm run demo
```

Press play on **Night Drive**, open the customer email, then check the sample PDF. The demo runs offline after installation. It uses a synthesized beat and a fictional order. It needs no accounts and has no send action.

For a terminal without a desktop, run `npm run build` and `./bin/beat-send demo --json` to get the local preview path.

## Deliver your first beat

**1. Set up your studio.** Pick the producer name buyers will see. English and USD are the defaults. You can also send Korean emails and choose from seven currencies.

```sh
./bin/beat-send init --name "Mira Vale" --language en --currency USD
```

**2. Prepare an order.** Use your actual purchase ID, buyer details, WAV and finished license PDF. A local preview needs no connected accounts. Keep the preview folder private.

```sh
./bin/beat-send delivery prepare \
  --order-id "STORE-1042" --beat "Night Drive" --type WAV \
  --name "Alex Rivera" --email alex@example.invalid --price 49.00 \
  --wav "./Night Drive.wav" --license-pdf "./License.pdf"
```

**3. Review and send.** Open the returned `previewHtmlPath`. Listen, verify the mailbox and price, and read both documents. [Connect Drive and Gmail](docs/AUTH_SETUP.md), then follow the [approval and send steps](docs/FIRST_DELIVERY.md#approve-and-send). Approval alone sends nothing.

> [!IMPORTANT]
> Sending gives **anyone with a Google Drive link** read access to the corresponding audio or stems. Gmail delivers those links and the attached license PDF to one buyer. Only send files you’re comfortable sharing this way.

## What goes to the buyer

| License tier | Audio files | Also included |
| --- | --- | --- |
| WAV | Mixed WAV | Email and license PDF |
| TRACKOUT | Mixed WAV and stems ZIP | Email and license PDF |
| UNLIMITED | Mixed WAV and track stems ZIP | Email and license PDF |

You supply the rights and terms. BeatSend puts your name on the delivery, checks file hashes against the approved draft and keeps a local record to prevent duplicate sends. It starts after you’ve verified payment.

- **Already have a license PDF?** Your reviewed PDF stays unchanged. [Word templates](templates/licenses/README.md) are optional.
- **Keep files on BeatStars?** With approved Studio access you can [fetch missing assets](docs/AUTH_SETUP.md#beatstars-optional). Local files work independently.
- **Working with an assistant?** Each command supports structured output. The [agent guide](skills/beat-send/SKILL.md) keeps approval in your hands.

## Development

```sh
npm run typecheck
npm test
./bin/beat-send --help
```

The tests use temporary libraries, synthetic orders and simulated providers. The DOCX tests also need Python 3 and `python-docx`. See [storage and recovery](docs/STORAGE.md) before upgrading an existing installation. Please use fictional orders in bug reports.

## License

[MIT](LICENSE) for the code. The BeatSend name, logo and branding are [reserved separately](NOTICE.md). Your beat licenses remain yours.

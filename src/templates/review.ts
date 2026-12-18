import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { Draft } from '../application/draft-store'
import type { Producer } from '../config/producer'
import { localAssets } from '../config/assets'
import { LICENSE_TIERS } from '../config/licenses'
import { root, draftFiles } from '../config/paths'
import { formatPrice } from '../domain/invoice'
import { escapeHtml as h } from './email-renderer'

const logoPath = path.join(root, 'docs/assets/beatsend.png')
const logo = fs.existsSync(logoPath) ? `<img width="46" alt="" src="data:image/png;base64,${fs.readFileSync(logoPath,'base64')}">` : ''
const css = fs.readFileSync(path.join(root, 'src/templates/review.css'), 'utf8')
const script = fs.readFileSync(path.join(root, 'src/templates/player.js'), 'utf8').replace(/\r\n/g,'\n')
const scriptHash = createHash('sha256').update(script).digest('base64')

function icon(lines: string) {
  return `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7">${lines}</svg>`
}
const icons = {
  mail: icon('<rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="m3 6 9 7 9-7"/>'),
  pdf: icon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h5"/>'),
  stems: icon('<path d="M3 9v6m5-9v12m5-16v20m5-16v12m4-9v6"/>'),
  arrow: icon('<path d="M6 18 18 6M6 6h12v12"/>'),
}
function documentLink(kind: keyof typeof icons, file: string, label: string, description: string) {
  return `<a class="doc" target="_blank" rel="noopener noreferrer" href="${file}"><span class="glyph">${icons[kind]}</span>
    <span><strong>${label}</strong><small>${description}</small></span>${icons.arrow}</a>`
}
export function renderReview(d: Draft, producer: Producer, demo = false) {
  const { order, waveform, assets } = d
  const { beatName, licenseType, customerName, customerEmail, price, sourceOrderId } = order
  const command = `./bin/beat-send delivery approve --draft ${d.draftId} --digest ${d.approvalDigest} --confirm --json`
  const bars = waveform.map(x => `<i style="height:${Math.max(4, Number(x))}%"></i>`).join('')
  const stems = assets.some(a => a.kind === 'stems')
  const tier = LICENSE_TIERS[licenseType].displayName
  const pdfInfo = d.templateHash === null ? 'PDF · Attached as supplied' : 'PDF · Final invoice added at send'
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${h(beatName)} · BeatSend</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; media-src 'self' file:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${css}</style></head>
<body><main>
<header><div class="brand">${logo}BeatSend</div><span class="status">${demo ? 'Offline demo' : 'Local preview'}</span></header>
<section class="track">
  <div class="meta">Delivery review <b>/</b> <span>${h(sourceOrderId)}</span></div>
  <h1>${h(beatName)}</h1>
  <div class="artist">Produced by <strong>${h(producer.name)}</strong><span class="tag">WAV</span>${stems ? '<span class="tag">STEMS</span>' : ''}</div>
  <audio controls preload="metadata" src="${localAssets.wav}"></audio>
  <div class="player" hidden>
    <button aria-label="Play beat"><svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M6 3v18l15-9z"/><path hidden d="M5 4h5v16H5zM14 4h5v16h-5z"/></svg></button>
    <div class="wave"><div class="bars" aria-hidden="true">${bars}</div>
    <input aria-label="Seek through beat" type="range" min="0" max="1000" value="0"></div>
    <output>0:00</output>
  </div>
</section>
<div class="grid">
  <section><h2>Order details</h2>
  <dl><dt>Recipient</dt><dd>${h(customerName)}<small>${h(customerEmail)}</small></dd>
  <dt>License</dt><dd>${tier}</dd>
  <dt>Price</dt><dd>${h(formatPrice(price, producer.currency))} <span>${producer.currency}</span></dd>
  ${demo ? '' : `<dt>Draft date</dt><dd>${h(d.effectiveDate)}</dd>`}</dl></section>
  <section><h2>Review files</h2>
  ${documentLink('mail',draftFiles.html,'Customer email',producer.language === 'ko' ? 'Korean · HTML preview' : 'English · HTML preview')}
  ${documentLink('pdf',draftFiles.pdf,'License agreement',pdfInfo)}
  ${stems ? documentLink('stems',localAssets.stems,'Track stems','ZIP archive') : ''}
  </section>
</div>
${demo ? '' : `<details><summary>Delivery details and approval command</summary>
<p><a href="${draftFiles.text}">Plain text email</a> · <a href="${draftFiles.draft}">Order, file hashes and invoice preview</a> · <a href="${localAssets.wav}">Open WAV</a></p>
<p>Check the recipient, price, files, and license before running this command in your terminal. Approval only records your review. Sending is a separate step and makes the audio accessible to anyone with its Drive link.</p>
<code>${h(command)}</code></details>`}
<footer>${icon('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 5v2"/>')}
${demo ? 'Sample order only. Nothing can be sent from this demo.' : 'Local copy of the draft. Run delivery status to check for a receipt.'}</footer>
</main><script>${script}</script></body></html>`
}

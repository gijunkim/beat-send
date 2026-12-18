import type { Producer } from '../config/producer'
import { LICENSE_TIERS, parseLicenseType } from '../config/licenses'
import type { LicenseType, AssetKind } from '../domain/types'
import { validateDriveLink } from '../domain/validation'
import { fail } from '../domain/errors'
import { ASSETS, localAssets } from '../config/assets'
import { EMAIL, csp } from './email-registry'

interface Fields {
  licenseType: LicenseType
  customerName: string
  beatName: string
  invoiceNumber?: string
  customMessage?: string
}
interface Links { wavLink: string; stemsLink?: string }
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escapeHtml(s: string) { return s.replace(/[&<>"']/g, c => entities[c]) }
const h = escapeHtml
const table = (content: string, style = '') =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${style}">${content}</table>`
const row = (body: string, style: string) => `<tr><td style="${style}">${body}</td></tr>`
const card = (content: string) => table(row(content, 'padding:22px'), 'border:1px solid #e5e6ed;border-radius:14px;margin-top:22px')
const heading = (s: string) => `<h2 style="font-size:18px;margin:0 0 12px;color:#121421">${h(s)}</h2>`

export function renderEmail(input: Fields & Links, producer: Producer) {
  return render(input, { wav: input.wavLink, stems: input.stemsLink }, false, producer)
}
export function renderPreviewEmail(input: Fields, producer: Producer) {
  return render(input, localAssets, true, producer)
}
function render(input: Fields, links: Partial<Record<AssetKind,string>>, preview: boolean, producer: Producer) {
  const e = EMAIL[producer.language]
  const terms = producer.terms[input.licenseType] ?? []
  const summary = terms.length ? `<ul style="margin:12px 0 0;padding-left:18px;font-size:14px;color:#474b60">${terms.map(s => `<li style="margin-top:6px">${h(s)}</li>`).join('')}</ul>` : ''
  const social = producer.instagram ? `Instagram: @${producer.instagram}` : ''
  const instagramUrl = `https://instagram.com/${producer.instagram}`
  const signature = social ? `<br><a style="color:#5342bb" href="${h(instagramUrl)}">${h(social)}</a>` : ''
  const { beatName, customerName, customMessage, invoiceNumber } = input
  const tier = LICENSE_TIERS[parseLicenseType(input.licenseType)]
  const title = tier.formatContractTitle(beatName, customerName, producer)
  const greeting = e.greeting(customerName)
  const thanks = e.thanks(beatName, tier.displayName)
  const downloads = tier.requiredAssets.map(kind => {
    const link = links[kind]
    if (!link) fail('ASSET_MISSING', `Missing ${kind} link.`)
    if (!preview) validateDriveLink(link)
    return { label: e.label(tier.labels?.[kind] ?? ASSETS[kind].label), link }
  })
  const badge = invoiceNumber ? `<span style="display:inline-block;padding:3px 10px;background:#ecebff;color:#423597;border-radius:20px;font:600 12px monospace;margin-bottom:12px">${h(invoiceNumber)}</span>` : ''
  const message = customMessage ? table(row(h(customMessage).replace(/\r?\n/g,'<br>'),
    'padding:16px 20px;border-left:3px solid #6756dc;background:#f6f5ff'), 'margin-top:20px') : ''
  const actions = downloads.map(({ label, link }) => {
    const url = h(link)
    return table(row(`<a href="${url}" style="display:block;padding:14px 8px;color:white;font-weight:700;text-decoration:none">${h(label)}</a>`,
      'text-align:center;background:#252046;border-radius:9px') +
      row(`<a href="${url}" style="font-size:12px;color:#565978;word-break:break-all">${url}</a>`, 'padding:6px 2px 12px'), 'table-layout:fixed')
  }).join('')
  const body = row(`<strong style="letter-spacing:3px;font-size:23px">${h(producer.name)}</strong>`, 'padding:25px 28px;background:#0f1117;color:white') +
    row('', 'height:3px;background:#7767ef;background-image:linear-gradient(90deg,#7767ef,#59dbc2)') +
    row(h(title), 'padding:15px 28px;background:#f2f3f8;font-size:12px;font-weight:600;letter-spacing:.3px') +
    row(`<h1 style="font-size:22px;margin:0 0 8px">${h(greeting)}</h1>${h(thanks)}${message}` +
      card(heading(e.download) + actions) +
      card(heading(e.license) + badge + `<div>${h(e.attachment)}</div>${summary}`) +
      `<p style="margin:28px 0 0">${h(e.closing)}<br><strong>${h(producer.name)}</strong>${signature}</p>`, 'padding:28px 5%')
  const html = `<!doctype html><html lang="${producer.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${preview ? csp : ''}</head>
<body style="margin:0;background:#eef0f5;font:16px/1.65 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',Arial,sans-serif;color:#202335;overflow-wrap:anywhere">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${h(e.preheader)}</div>
${table(row(table(body, 'max-width:620px;margin:auto;background:white;border-radius:16px;overflow:hidden;table-layout:fixed'), 'padding:20px 2%'))}</body></html>`
  const text = [producer.name, title, '', greeting, thanks, ...(customMessage ? ['', customMessage] : []),
    '', e.download, ...downloads.map(d => `${d.label}  ${d.link}`), '', e.license, ...(invoiceNumber ? [invoiceNumber] : []),
    e.attachment, ...terms.map(s => `• ${s}`), '', e.closing, producer.name, ...(social ? [`${social}  ${instagramUrl}`] : [])].join('\n')
  return { subject: tier.formatSubject(beatName, producer), html, text, templateVersion: EMAIL.version }
}

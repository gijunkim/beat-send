import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import type { Currency } from '../config/producer'
import { files } from '../config/paths'
import { LICENSE_TIERS } from '../config/licenses'
import { fail } from '../domain/errors'
import { formatPrice } from '../domain/invoice'
import { validateHeader } from '../domain/validation'
import type { LicenseData } from '../domain/types'

export async function renderLicense(data: LicenseData, templatesDir: string, fontPath: string, currency: Currency) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beatsend-pdf-'))
  const template = path.join(templatesDir, LICENSE_TIERS[data.licenseType].docxTemplate)
  const output = path.join(tmp, 'license.pdf')
  try {
    const { beatName, customerName, licenseType, invoiceNumber, effectiveDate, price } = data
    const result = await new Promise<string>((resolve, reject) => {
      const child = execFile(files.python, [files.renderer, template, output],
        { shell: false, timeout: 110000, encoding: 'utf8', env: { BEATSEND_FONT_PATH: fontPath,
          PATH: process.env.PATH, HOME: os.homedir(), TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1' } },
        (err, stdout) => err ? reject(err) : resolve(stdout.trim()))
      child.stdin!.on('error', reject).end(JSON.stringify({ beatName, customerName, licenseType, contractLayout: LICENSE_TIERS[licenseType].contractLayout, invoiceNumber, effectiveDate, price: formatPrice(price,currency) }))
    })
    const pdf = fs.readFileSync(output)
    validateHeader('pdf', pdf)
    if (result !== `OK:${pdf.length}`) throw new Error()
    return pdf
  } catch { return fail('LICENSE_RENDER_FAILED', 'Check the DOCX fields, python-docx and LibreOffice.') }
  finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

import nodemailer from 'nodemailer'
import { settings, type Environment } from '../auth/environment'
import type { Mail, SmtpReceipt } from '../domain/types'
import { verifyReceipt } from '../domain/delivery-guard'
import { validateEmail, validateHeader } from '../domain/validation'
import { fail } from '../domain/errors'

type Address = string | { address: string }
const addresses = (items: Address[]) => items.map(x => typeof x === 'string' ? x : x.address)
export function gmail(get: Environment, create = nodemailer.createTransport) {
  const user = get(settings.gmailUser), pass = get(settings.gmailPassword)
  if (!user || !pass) fail('AUTH_REQUIRED', 'Gmail credentials are missing.')
  const from = validateEmail(user)
  const smtp = create({ service: 'gmail', auth: { user, pass }, disableFileAccess: true, disableUrlAccess: true })
  return {
    verify: () => smtp.verify(),
    async sendEmail(mail: Mail): Promise<SmtpReceipt> {
      const { subject, text, html, pdf, messageId } = mail
      const to = validateEmail(mail.to)
      validateHeader('pdf', pdf)
      try {
        const info = await smtp.sendMail({ messageId, from, to, envelope: { from, to: [to] }, subject, html, text,
          attachments: [{ filename: `License_${mail.invoiceNumber}.pdf`, content: pdf, contentType: 'application/pdf' }] })
        const receipt = { messageId: info.messageId, response: info.response,
          accepted: addresses(info.accepted), rejected: addresses(info.rejected) }
        verifyReceipt(receipt, messageId, to)
        return receipt
      } catch { return fail('SMTP_FAILED', 'Gmail submission could not be confirmed.') }
    },
  }
}

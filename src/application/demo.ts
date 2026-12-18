import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { paths, draftFiles } from '../config/paths'
import { readProducer } from '../config/producer'
import { localAssets } from '../config/assets'
import { writePrivate } from '../domain/storage'
import { renderReview } from '../templates/review'
import { DraftStore } from './draft-store'
import { deliveryService } from './delivery-service'
import { initialize } from './init'
import { demoBeat, demoPdf } from './demo-assets'

export async function runDemo(open: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beatsend-demo-'))
  const p = paths({ BEATSEND_HOME: path.join(dir,'sample') })
  const previewHtmlPath = path.join(dir,draftFiles.preview)
  try {
    initialize(p, { name:'Mira Vale' })
    const wav = path.join(dir,localAssets.wav)
    const licensePdf = path.join(dir,draftFiles.pdf)
    writePrivate(wav,demoBeat())
    writePrivate(licensePdf,demoPdf())
    const result = await deliveryService(p).prepareDelivery({
      sourceOrderId:'DEMO-001', customerName:'Alex Rivera', customerEmail:'alex@example.invalid',
      price:49, licenseType:'WAV', beatName:'Night Drive', wav, licensePdf,
    })
    const draft = await new DraftStore(p).load(result.draftId)
    const email = path.join(path.dirname(result.previewHtmlPath),draftFiles.html)
    writePrivate(path.join(dir,draftFiles.html),fs.readFileSync(email))
    writePrivate(previewHtmlPath,renderReview(draft, readProducer(p), true))
  } finally {
    // Only the four static demo files survive. There is no approvable draft.
    fs.rmSync(p.home,{ recursive:true, force:true })
  }
  const opened = open && spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open',
    [previewHtmlPath], { stdio:'ignore', timeout:5000 }).status === 0
  return { previewHtmlPath, opened, emailSubmitted:false }
}

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { files } = require('../dist/config/paths')
const { LICENSE_TIERS } = require('../dist/config/licenses')
const { fixture } = require('./fixtures.cjs')

const python = process.env.BEATSEND_TEST_PYTHON || files.python
const harness = String.raw`
import sys, os, runpy, json
from pathlib import Path
from unittest.mock import patch
from docx import Document
from docx.enum.text import WD_COLOR_INDEX
from docx.oxml.ns import qn
script, template, output, tier = sys.argv[1:]
doc = Document()
p = doc.add_paragraph()
if tier == 'UNLIMITED':
    for chunk in ['Sunrise {{effective','Date}} / {{cust','omerName}} / {{beat','Name}} / {{pri','ce}}.']:
        p.add_run(chunk).bold = True
    writer = doc.add_paragraph()
    writer.add_run('{{customer')
    writer.add_run('Name}}, owns 50% of the writers share.')
    for run in p.runs + writer.runs:
        run.font.highlight_color = WD_COLOR_INDEX.YELLOW
    header = doc.sections[0].header.paragraphs[0]
    header.add_run('Receipt Invo')
    header.add_run('ice# {{invoice')
    header.add_run('Number}} ')
else:
    p.add_run('Studio Iris – “').italic = True
    p.add_run('BE').bold = True
    p.add_run('AT” ' + tier + ' LICENSE CONTRACT | ')
    p.add_run('구').bold = True
    p.add_run('매자')
for run in p.runs:
    run.font.name = 'Arial Unicode MS'
doc.sections[0].first_page_header.paragraphs[0].add_run('계약서').font.name = 'Calibri'
doc.add_paragraph('This original clause stays unchanged.').runs[0].font.highlight_color = WD_COLOR_INDEX.YELLOW
doc.save(template)
def convert(cmd, **kwargs):
    assert cmd[1] == '--headless' and cmd[2].startswith('-env:UserInstallation=file://')
    assert cmd[2].endswith('/lo-profile') and cmd[3:6] == ['--convert-to','pdf','--outdir']
    assert not kwargs['shell'] and kwargs['check']
    assert Path(cmd[-1]).parent == Path(cmd[-2])
    profile = Path(cmd[-2]) / 'lo-profile'
    assert cmd[2] == '-env:UserInstallation=' + profile.as_uri()
    staged = profile / 'user/fonts/NotoSansKR.ttf'
    expected = Path(script).resolve().parent.parent / 'templates/fonts/NotoSansKR.ttf'
    assert staged.is_file() and staged.samefile(expected)
    filled = Document(cmd[-1])
    p = filled.paragraphs[0]
    def check_fonts(run, latin):
        fonts = run._r.rPr.rFonts
        assert fonts.get(qn('w:eastAsia')) == 'Noto Sans KR'
        for attr in ('w:ascii','w:hAnsi'):
            assert fonts.get(qn(attr)) == latin
    for word in ('밤', '홍'):
        check_fonts(next(r for r in p.runs if word in r.text), 'Times New Roman')
    check_fonts(filled.sections[0].first_page_header.paragraphs[0].runs[0], 'Calibri')
    assert filled.paragraphs[-1].runs[0].font.highlight_color == WD_COLOR_INDEX.YELLOW
    if tier == 'UNLIMITED':
        writer = filled.paragraphs[1]
        assert writer.runs[0]._r.rPr.rFonts.get(qn('w:eastAsia')) == 'Noto Sans KR'
        for run in p.runs + writer.runs:
            assert not run._r.xpath('./w:rPr/w:highlight')
    result = dict(title=p.text, tail=filled.paragraphs[-1].text, writer=filled.paragraphs[1].text,
                  invoice=filled.sections[0].header.paragraphs[0].text,
                  bold=[r.text for r in p.runs if r.bold], italic=[r.text for r in p.runs if r.italic])
    Path('result.json').write_text(json.dumps(result))
    Path(cmd[-1]).with_suffix('.pdf').write_bytes(b'%PDF-1.7 mock')
sys.argv = [script,template,output]
with patch('subprocess.run',convert), patch('shutil.which',return_value='soffice'):
    runpy.run_path(script,run_name='__main__')
`
for (const [tier,spec] of Object.entries(LICENSE_TIERS)) {
  test(`${tier} stdin and synthetic split-run DOCX preserve quotes, Korean and styles`, t => {
    const f = fixture(t)
    const template = path.join(f.p.templatesDir,spec.docxTemplate)
    const output = path.join(f.root,'output.pdf')
    const data = { licenseType:tier, contractLayout:spec.contractLayout, beatName:'밤 "빛" O\'Brien', customerName:'홍 "{{beatName}}" O\'Neil',
      price:'₩50,000', invoiceNumber:'PREVIEW-UL-123', effectiveDate:'Mon, 1 Jun 2026' }
    const result = spawnSync(python,['-B','-c',harness,files.renderer,template,output,tier],{
      cwd:f.root,input:JSON.stringify(data),encoding:'utf8',env:{ TMPDIR:f.root,HOME:require('node:os').homedir(),PATH:'/usr/bin:/bin' },
    })
    assert.equal(result.status,0,result.stderr)
    assert.equal(result.stdout.trim(),'OK:'+fs.statSync(output).size)
    assert.equal(fs.statSync(output).mode & 0o777,0o600)
    const doc = JSON.parse(fs.readFileSync(path.join(f.root,'result.json')))
    assert.equal(doc.tail,'This original clause stays unchanged.')
    if (tier === 'UNLIMITED') {
      assert.equal(doc.title,`Sunrise ${data.effectiveDate} / ${data.customerName} / ${data.beatName} / ${data.price}.`)
      assert.equal(doc.writer,data.customerName+', owns 50% of the writers share.')
      assert.equal(doc.invoice,'Receipt Invoice# '+data.invoiceNumber+' ')
    } else {
      assert.equal(doc.title,`Studio Iris – “${data.beatName}” ${tier} LICENSE CONTRACT | ${data.customerName}`)
      assert.deepEqual(doc.bold,[data.beatName,data.customerName])
      assert.deepEqual(doc.italic,['Studio Iris – “'])
    }
  })
}

test('font override is copied when profile symlinks are unavailable', t => {
  const f = fixture(t)
  const override = path.join(f.root,'override.ttf')
  fs.writeFileSync(override,'synthetic font')
  const result = spawnSync(python,['-B','-c',String.raw`
import runpy, sys
from pathlib import Path
from unittest.mock import patch
stage = runpy.run_path(sys.argv[1])['stage_font']
with patch.object(Path, 'symlink_to', side_effect=OSError):
    stage(Path('lo-profile'))
`,files.renderer],{ cwd:f.root, encoding:'utf8', env:{ HOME:require('node:os').homedir(), BEATSEND_FONT_PATH:override } })
  assert.equal(result.status,0,result.stderr)
  assert.equal(fs.readFileSync(path.join(f.root,'lo-profile/user/fonts/NotoSansKR.ttf'),'utf8'),'synthetic font')
})

test('Node PDF bridge sends only rendering fields via stdin with shell disabled and cleans up', async t => {
  const f = fixture(t)
  const { order,pdf } = require('./fixtures.cjs')
  const { Writable } = require('node:stream')
  const child = require('node:child_process')
  let invocation, tmp
  t.mock.method(child,'execFile',(command,args,options,callback) => {
    tmp = path.dirname(args[2])
    let payload = ''
    return { stdin:new Writable({
      write(chunk,encoding,done) { payload += chunk; done() },
      final(done) {
        invocation = { command,args,options,data:JSON.parse(payload) }
        fs.writeFileSync(args[2],pdf)
        callback(null,'OK:'+pdf.length+'\n')
        done()
      },
    }) }
  })
  const { renderLicense } = require('../dist/adapters/license-pdf')
  const fields = { ...order,invoiceNumber:'PREVIEW-WV-123',effectiveDate:'Mon, 1 Jun 2026' }
  const fontPath = path.join(f.root,'override.ttf')
  const bytes = await renderLicense(fields,f.p.templatesDir,fontPath,'KRW')
  assert.equal(invocation.options.env.BEATSEND_FONT_PATH,fontPath)
  assert.deepEqual(bytes,pdf)
  assert.equal(invocation.command,'/usr/bin/python3')
  assert.equal(invocation.options.shell,false)
  assert.deepEqual(invocation.args,[files.renderer,path.join(f.p.templatesDir,'WAV_LICENSE.docx'),path.join(tmp,'license.pdf')])
  const { customMessage,sourceOrderId,customerEmail,...rendered } = fields
  assert.deepEqual(invocation.data,{ ...rendered,contractLayout:'title',price:'₩50,000' })
  assert(!fs.existsSync(tmp))
})

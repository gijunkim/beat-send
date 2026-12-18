const ko = {
  preheader: '구매하신 비트 파일과 라이센스 계약서를 보내드립니다.',
  greeting: (name: string) => `안녕하세요, ${name}님!`,
  thanks: (beat: string, tier: string) => `“${beat}” ${tier} 라이센스를 구매해주셔서 감사합니다.`,
  download: '비트 다운로드',
  label: (asset: string) => `${asset} 파일 다운로드`,
  license: '라이센스 안내',
  attachment: '첨부된 라이센스 계약서(PDF)를 확인해주세요.',
  closing: '감사합니다,',
}
const en: typeof ko = {
  preheader: 'Your beat files and license are ready.',
  greeting: name => `Hi ${name},`,
  thanks: (beat, tier) => `Thanks for buying the ${tier} license for “${beat}”.`,
  download: 'Your files',
  label: asset => `Download ${asset}`,
  license: 'Your license',
  attachment: 'Your license agreement is attached as a PDF.',
  closing: 'Thanks,',
}
export const EMAIL = { version: '2.1.0', en, ko }
export const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; base-uri 'none'; form-action 'none'">`

import QRCode from 'qrcode'
export { parseRotatingQrPayload, rotatingQrPayload } from './antiCheat'

export async function renderQrDataUrl(text: string, size = 420): Promise<string> {
  return QRCode.toDataURL(text, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#171a20', light: '#ffffff' },
  })
}

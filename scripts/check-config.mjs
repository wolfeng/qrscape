import fs from 'node:fs';
import QRCode from 'qrcode';

const config = JSON.parse(
  fs.readFileSync(new URL('../config/site.json', import.meta.url), 'utf8'),
);
for (const [name, value] of Object.entries({
  qrContent: config.qrContent,
  'sign.chinese': config.sign?.chinese,
  'sign.english': config.sign?.english,
})) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`config/site.json 中的 ${name} 必须是非空字符串`);
  }
}
QRCode.create(config.qrContent.trim(), { errorCorrectionLevel: 'M' });
console.log('Site configuration is valid.');

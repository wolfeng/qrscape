import config from '@/config/site.json';

export const siteConfig = {
  qrContent: config.qrContent.trim(),
  sign: {
    chinese: config.sign.chinese.trim(),
    english: config.sign.english.trim(),
  },
};

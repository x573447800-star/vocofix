// VocoFix 国内直连静态站点 Cloudflare Workers 配置（hmclab-site-vocofix -> vocofix.hmclab.cn）
export default {
  worker: {
    name: 'hmclab-site-vocofix',
    compatibilityDate: '2026-12-27',
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none'
    },
    domains: ['vocofix.hmclab.cn']
  }
};

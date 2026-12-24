// @ts-check
import { defineConfig } from 'astro/config';

// 静的な HTML として dist/ に書き出す(Cloudflare でも普通のサーバーでも動く)
export default defineConfig({
  site: 'https://kudaken.com',
  trailingSlash: 'ignore',
  build: {
    format: 'directory', // /works/ → dist/works/index.html
    assets: '_astro',    // CSS・JS・画像は中身から名前が付く(キャッシュ対策)
  },
  // 古いサイトのページ(/profile/ など)から、トップの見出しへ移す。
  // 静的に書き出すと、すぐに移る小さな HTML(profile/index.html など)ができるので、どのサーバーでも動く
  redirects: {
    '/profile': '/#profile',
    '/link': '/#link',
    '/contact': '/#contact',
  },
});

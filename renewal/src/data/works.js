// 作品の一覧。トップの流れる文字と WORKS ページの両方が、ここから作られる。
import browyear from '../assets/works/browyear.jpg';
import dokodemoEn from '../assets/works/dokodemo-en.jpg';
import edmAge from '../assets/works/edm-age.jpg';

export const works = [
  {
    slug: 'browyear',
    name: 'BROWYEAR',          // 流れる文字・WORKS ページの英字の名前
    title: 'Browyear',         // 日本語の名前(表示名)
    category: 'Chrome 拡張機能',
    image: browyear,
    alt: 'Browyear のダッシュボード画面',
    description: '「あなたのインターネットの一年。」がテーマの Chrome 拡張機能。サイトごとの利用時間と訪問回数、動画を見ていた時間を端末の中だけで記録し、毎日の統計と、月間・年間のレポートで見せます。レポートはスライドで見られて、まとめ画像を SNS に共有することもできます。',
    note: '無料で使えます。カテゴリを増やせる Pro(買い切り)と、複数の端末の記録を暗号化して同期できる Cloud(月額)もあります。',
    links: [
      { label: 'VISIT SITE', href: 'https://browyear.kudaken.com/' },
      { label: 'CHROME WEB STORE', href: 'https://chromewebstore.google.com/detail/browyear/iojgkiajfiaoglgeabcnaddhljlnihpo' },
    ],
  },
  {
    slug: 'dokodemo-en',
    name: 'DOKODEMO-EN',
    title: 'どこでも円',
    category: 'Chrome 拡張機能',
    image: dokodemoEn,
    alt: 'どこでも円の紹介ページ',
    description: '海外サイトの価格をドラッグで選ぶだけで、その時点の為替レートで日本円に変換して表示する拡張機能。',
    links: [
      { label: 'CHROME WEB STORE', href: 'https://chromewebstore.google.com/detail/%E3%81%A9%E3%81%93%E3%81%A7%E3%82%82%E5%86%86/ndneolihmlmbncldfiobekcemfhpemoi?hl=ja' },
      { label: 'GITHUB', href: 'https://github.com/kudaken0/Dokodemo-En/releases/' },
    ],
  },
  {
    slug: 'edm-age',
    name: 'EDM AGE',
    title: 'EDM年齢診断',
    category: 'Web アプリ',
    image: edmAge,
    alt: 'EDM年齢診断のトップ画面',
    description: '2000年から2026年までのダンスミュージックの名曲から、好きな曲と知っている曲を選ぶだけで、あなたの耳が何歳かを測る診断サイト。',
    links: [
      { label: 'VISIT SITE', href: 'https://edm-age.kudaken.com/' },
    ],
  },
];

// SNS(メニュー・LINK・フッターで使う)
export const social = [
  { name: 'X', sub: '@kudaken0', href: 'https://x.com/kudaken0' },
  { name: 'INSTAGRAM', sub: '@kudaken0', href: 'https://www.instagram.com/kudaken0/' },
  { name: 'YOUTUBE', sub: '/kudaken', href: 'https://www.youtube.com/kudaken' },
];

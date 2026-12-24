// お問い合わせフォームの送り先(SSGform)と、bot よけ(Cloudflare Turnstile)の設定。
// どちらもページの HTML に出る公開の値なので、ここに書いてよい(秘密の鍵は SSGform の管理画面にだけ入れる)。
// SSGFORM_ID: SSGform でフォームを作ると出る URL(https://ssgform.com/s/○○)の ○○ の部分
export const SSGFORM_ID = 'WzyxQqRuYaA5';
// TURNSTILE_SITEKEY: Cloudflare の Turnstile のサイトキー。空なら Turnstile は出さない
export const TURNSTILE_SITEKEY = '0x4AAAAAAG_0owCM1ohkfADa';

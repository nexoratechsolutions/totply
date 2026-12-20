import { useState } from 'react';

const palette = ['sage', 'clay', 'slate', 'sand', 'rose', 'teal', 'lavender'];
const safeIcon = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

export function accountColor(issuer) {
  let hash = 0;
  for (const char of issuer) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return palette[hash % palette.length];
}

export function AccountArt({ account, size = 36 }) {
  const [failed, setFailed] = useState('');
  const icon = safeIcon.test(account.icon ?? '') && failed !== account.icon ? account.icon : null;
  const label = Array.from(account.issuer.trim())[0]?.toUpperCase() ?? '•';
  return <span className={`account-art ${icon ? 'custom' : accountColor(account.issuer)}`} style={{ width: size, height: size, fontSize: Math.round(size * .43) }} aria-hidden="true">
    {icon ? <img src={icon} alt="" onError={() => setFailed(account.icon)} draggable="false" /> : label}
  </span>;
}

export function accountHint(account) {
  return account.accountName || account.site || 'Authenticator account';
}

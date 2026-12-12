export function accountEmail(value) {
  if(typeof value!=='string')return ''
  const email=value.trim()
  return email.length<=254 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)?email:''
}
export function googleEmail(text){
  return accountEmail(text.match(/^\s*Signed in as\s+([^\s]+@[^\s]+)\s+\(Google OAuth\)/im)?.[1])
}

// A file claim only checks consistency with an identity the CLI already confirmed.
// Never return a credential or an entire decoded payload from this function.
export function codexEmail(auth){
  const tokens=auth?.tokens
  if(auth?.OPENAI_API_KEY||(auth?.auth_mode&&auth.auth_mode!=='chatgpt')||
     ![tokens?.id_token,tokens?.access_token,tokens?.refresh_token].every(v=>typeof v==='string'&&v.trim()&&v.length<=65536))return ''
  try{return accountEmail(JSON.parse(Buffer.from(tokens.id_token.split('.')[1],'base64url')).email)}catch{return ''}
}

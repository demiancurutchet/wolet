// Wolet · autenticación compartida: tokens de Firebase (login con Google) y tokens propios del conector (OAuth).
const crypto=require('crypto');
const PROYECTO='wolet-286e2';
const UID=process.env.WOLET_UID||'hu94To2FqihWP7pDZoISCGwFHt12';
const BASE='https://wolet.vercel.app';

/* ---------- token de Firebase: firma de Google, proyecto y que sea la cuenta de Demi ---------- */
let certs={exp:0,keys:{}};
async function idTokenValido(tok){
  try{
    const [h,p,sig]=String(tok).split('.');const head=JSON.parse(Buffer.from(h,'base64url'));const pay=JSON.parse(Buffer.from(p,'base64url'));
    if(Date.now()>certs.exp){const r=await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');const m=(r.headers.get('cache-control')||'').match(/max-age=(\d+)/);certs={keys:await r.json(),exp:Date.now()+(m?+m[1]*1000:3600e3)}}
    const cert=certs.keys[head.kid];if(!cert||head.alg!=='RS256')return false;
    const firma=crypto.verify('RSA-SHA256',Buffer.from(h+'.'+p),crypto.createPublicKey(cert),Buffer.from(sig,'base64url'));
    const now=Date.now()/1000;
    return firma&&pay.aud===PROYECTO&&pay.iss==='https://securetoken.google.com/'+PROYECTO&&pay.exp>now&&pay.iat<=now+300&&pay.sub===UID;
  }catch(e){return false}
}

/* ---------- tokens propios (firmados con HMAC, sin guardar nada) ----------
   La llave sale de la cuenta de servicio de Firebase. Para invalidar TODOS los tokens:
   cargar o cambiar WOLET_OAUTH_SAL en Vercel y volver a conectar el conector. */
function llave(){
  const sa=process.env.FIREBASE_SA||'';if(sa.length<100)throw new Error('Falta FIREBASE_SA en Vercel.');
  return crypto.createHash('sha256').update('wolet-oauth-v1|'+(process.env.WOLET_OAUTH_SAL||'')+'|'+sa).digest();
}
function firmar(datos,segundos){
  const p=Buffer.from(JSON.stringify({...datos,sub:UID,exp:Math.floor(Date.now()/1000)+segundos,n:crypto.randomBytes(6).toString('base64url')})).toString('base64url');
  return 'w1.'+p+'.'+crypto.createHmac('sha256',llave()).update(p).digest('base64url');
}
function leerToken(tok,tipo){
  try{
    const [v,p,s]=String(tok).split('.');if(v!=='w1'||!p||!s)return null;
    const a=Buffer.from(s),b=Buffer.from(crypto.createHmac('sha256',llave()).update(p).digest('base64url'));
    if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return null;
    const d=JSON.parse(Buffer.from(p,'base64url'));
    if(d.t!==tipo||d.sub!==UID||!(d.exp>Date.now()/1000))return null;
    return d;
  }catch(e){return null}
}

/* solo se devuelven códigos a Claude (web) o a un programa en esta misma compu */
function redirectPermitido(u){
  try{
    const x=new URL(u);if(x.hash||x.username||x.password)return false;
    if(x.protocol==='https:'&&['claude.ai','claude.com'].includes(x.hostname)&&x.pathname==='/api/mcp/auth_callback')return true;
    if(x.protocol==='http:'&&['localhost','127.0.0.1'].includes(x.hostname))return true;
    return false;
  }catch(e){return false}
}

module.exports={UID,PROYECTO,BASE,idTokenValido,firmar,leerToken,redirectPermitido};

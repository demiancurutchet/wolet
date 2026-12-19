// Wolet · login del conector (OAuth 2.1 con PKCE, sin estado). Así la clave no va más en la URL:
// Claude abre /authorize, Demi entra con Google, y Claude recibe un token que vence en 1 hora (se renueva solo).
// Rutas (vercel.json): /.well-known/oauth-protected-resource, /.well-known/oauth-authorization-server,
// /register, /authorize, /token → /api/oauth?op=…
const crypto=require('crypto');
const A=require('./_auth');
const RECURSO=A.BASE+'/api/wolet';
const HORA=3600,DIAS60=60*86400;

function cuerpo(req){
  const b=req.body;if(b&&typeof b==='object')return b;
  const s=String(b||'');if(!s)return {};
  try{return JSON.parse(s)}catch(e){return Object.fromEntries(new URLSearchParams(s))}
}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function validar(q){
  if(!A.redirectPermitido(q.redirect_uri))return 'La dirección de vuelta no es de Claude.';
  if(q.response_type!=='code')return 'Falta response_type=code.';
  if(!q.client_id)return 'Falta client_id.';
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(String(q.code_challenge||''))||q.code_challenge_method!=='S256')return 'Falta PKCE (S256).';
  return '';
}

function pagina(q,error){
  const datos=JSON.stringify({redirect_uri:q.redirect_uri,code_challenge:q.code_challenge,state:q.state||'',client_id:q.client_id}).replace(/</g,'\\u003c');
  const destino=(()=>{try{const h=new URL(q.redirect_uri).hostname;return h==='localhost'||h==='127.0.0.1'?'Claude en esta compu':'Claude'}catch(e){return 'Claude'}})();
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wolet · Conectar con Claude</title><link rel="icon" href="/icon-v3-192.png"><meta name="robots" content="noindex">
<style>
:root{--bg:#EDF3EF;--ink:#0B1A11;--mut:#4B5E52;--acc:#15803D;--slab:#0A2016}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:20px}
.card{width:100%;max-width:400px;background:#fff;border-radius:28px;box-shadow:0 20px 60px -20px #0A201640;overflow:hidden}
.top{background:var(--slab);color:#fff;padding:28px 26px 24px;position:relative;overflow:hidden}
.top:before{content:"";position:absolute;inset:-40% -20% auto auto;width:260px;height:260px;border-radius:50%;background:radial-gradient(#4ADE8055,transparent 70%)}
.top img{width:52px;height:52px;border-radius:14px;background:#fff;display:block;margin-bottom:18px;position:relative}
.eye{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#86EFAC;font-weight:700}
h1{margin:6px 0 0;font-size:28px;line-height:1.1;letter-spacing:-.02em}
.body{padding:22px 26px 26px}
ul{margin:0 0 20px;padding:0;list-style:none}li{padding:9px 0;border-bottom:1px solid #E3ECE6;display:flex;gap:10px}li:last-child{border:0}
li b{color:var(--acc)}.mut{color:var(--mut);font-size:14px}
button{width:100%;border:0;border-radius:16px;padding:15px;font:600 16px system-ui,sans-serif;background:var(--acc);color:#fff;cursor:pointer}
button:disabled{opacity:.55;cursor:default}.sec{background:#fff;color:var(--mut);margin-top:8px;font-weight:500}
#msg{min-height:22px;margin:12px 0 0;font-size:14px;color:#B42318;text-align:center}
</style></head><body><main class="card">
<div class="top"><img src="/icon-v3-192.png" alt=""><div class="eye">Conectar</div><h1>${esc(destino)} quiere usar tu Wolet</h1></div>
<div class="body">${error?`<p id="msg" style="text-align:left">${esc(error)}</p>`:`
<ul><li><b>✓</b><span>Ver presupuesto, gastos y resumen</span></li>
<li><b>✓</b><span>Anotar gastos y marcar fijos pagados</span></li>
<li><b>✕</b><span>Mover plata: <span class="mut">Wolet no puede.</span></span></li></ul>
<p class="mut" id="quien">Solo funciona con tu cuenta de Google de Wolet.</p>
<button id="ok">Entrar con Google y permitir</button><button id="no" class="sec">Cancelar</button><p id="msg"></p>`}
</div></main>
${error?'':`<script type="module">
import {firebaseConfig} from '/config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
const D=${datos};const auth=getAuth(initializeApp(firebaseConfig));
const ok=document.getElementById('ok'),msg=document.getElementById('msg');
let user=null;onAuthStateChanged(auth,u=>{user=u;if(u){document.getElementById('quien').textContent='Vas a entrar como '+(u.email||'tu cuenta')+'.';ok.textContent='Permitir'}});
getRedirectResult(auth).then(r=>{if(r&&r.user)permitir(r.user)}).catch(e=>msg.textContent='No se pudo entrar: '+e.code);
async function permitir(u){
  ok.disabled=true;msg.textContent='';
  try{
    const r=await fetch('/api/oauth?op=approve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...D,idToken:await u.getIdToken(true)})});
    const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);
    ok.textContent='Listo, volviendo a Claude…';location.replace(j.redirect);
  }catch(e){msg.textContent=String(e.message||e);ok.disabled=false}
}
ok.onclick=async()=>{
  if(user)return permitir(user);
  const p=new GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});
  try{const r=await signInWithPopup(auth,p);permitir(r.user)}
  catch(e){if(e.code==='auth/popup-blocked'||e.code==='auth/cancelled-popup-request')signInWithRedirect(auth,p);else msg.textContent='No se pudo entrar: '+e.code}
};
document.getElementById('no').onclick=()=>{const u=new URL(D.redirect_uri);u.searchParams.set('error','access_denied');if(D.state)u.searchParams.set('state',D.state);location.replace(u)};
</script>`}</body></html>`;
}

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','content-type,authorization,mcp-protocol-version');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  if(req.method==='OPTIONS')return res.status(204).end();
  const q=req.query||{};
  try{
    switch(q.op){
      case 'prm':return res.status(200).json({resource:RECURSO,authorization_servers:[A.BASE],bearer_methods_supported:['header'],resource_name:'Wolet'});
      case 'asm':return res.status(200).json({issuer:A.BASE,authorization_endpoint:A.BASE+'/authorize',token_endpoint:A.BASE+'/token',registration_endpoint:A.BASE+'/register',
        response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],scopes_supported:['wolet']});
      case 'register':{
        if(req.method!=='POST')return res.status(405).json({error:'invalid_request'});
        const b=cuerpo(req);const ru=Array.isArray(b.redirect_uris)?b.redirect_uris:[];
        if(!ru.length||!ru.every(A.redirectPermitido))return res.status(400).json({error:'invalid_redirect_uri',error_description:'Solo se aceptan direcciones de Claude.'});
        return res.status(201).json({client_id:'wolet-'+crypto.randomBytes(9).toString('base64url'),client_id_issued_at:Math.floor(Date.now()/1000),client_name:String(b.client_name||'Claude').slice(0,80),
          redirect_uris:ru,token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']});
      }
      case 'authorize':{
        res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('X-Frame-Options','DENY');
        res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
        const e=validar(q);return res.status(e?400:200).send(pagina(q,e));
      }
      case 'approve':{
        if(req.method!=='POST')return res.status(405).json({error:'Usá POST'});
        const b=cuerpo(req);const e=validar({...b,response_type:'code',code_challenge_method:'S256'});if(e)return res.status(400).json({error:e});
        if(!await A.idTokenValido(b.idToken))return res.status(403).json({error:'Esa cuenta no es la de Wolet.'});
        const code=A.firmar({t:'code',cc:b.code_challenge,ru:b.redirect_uri,cid:b.client_id},120);
        const u=new URL(b.redirect_uri);u.searchParams.set('code',code);if(b.state)u.searchParams.set('state',b.state);
        return res.status(200).json({redirect:u.toString()});
      }
      case 'token':{
        if(req.method!=='POST')return res.status(405).json({error:'invalid_request'});
        const b=cuerpo(req);const mal=d=>res.status(400).json({error:'invalid_grant',error_description:d});
        if(b.grant_type==='authorization_code'){
          const d=A.leerToken(b.code,'code');if(!d)return mal('Código vencido o inválido.');
          if(b.redirect_uri!==d.ru)return mal('redirect_uri distinta.');
          if(crypto.createHash('sha256').update(String(b.code_verifier||'')).digest('base64url')!==d.cc)return mal('PKCE no coincide.');
        }else if(b.grant_type==='refresh_token'){
          if(!A.leerToken(b.refresh_token,'rt'))return mal('Sesión vencida: volvé a conectar.');
        }else return res.status(400).json({error:'unsupported_grant_type'});
        return res.status(200).json({access_token:A.firmar({t:'at'},HORA),token_type:'Bearer',expires_in:HORA,refresh_token:A.firmar({t:'rt'},DIAS60),scope:'wolet'});
      }
      default:return res.status(404).json({error:'not_found'});
    }
  }catch(e){return res.status(500).json({error:'server_error',error_description:e.message})}
};

// Wolet · conector para el asistente. Habla MCP (Streamable HTTP, sin estado) y también JSON simple.
// Auth: la clave WOLET_API_KEY va en ?k=… o en "Authorization: Bearer …". Solo para Demi.
// Firebase: cuenta de servicio en FIREBASE_SA (JSON completo). Ninguna clave vive en el repo.
const crypto=require('crypto');
const C=require('./_core');
const MP=require('./_mp');
const PROYECTO='wolet-286e2';
const UID=process.env.WOLET_UID||'hu94To2FqihWP7pDZoISCGwFHt12';
const DOC=`https://firestore.googleapis.com/v1/projects/${PROYECTO}/databases/(default)/documents/users/${UID}`;
const VERSION='1.2.0';

/* ---------- auth ---------- */
let certs={exp:0,keys:{}};
async function idTokenValido(tok){
  try{
    const [h,p,sig]=tok.split('.');const head=JSON.parse(Buffer.from(h,'base64url'));const pay=JSON.parse(Buffer.from(p,'base64url'));
    if(Date.now()>certs.exp){const r=await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');const m=(r.headers.get('cache-control')||'').match(/max-age=(\d+)/);certs={keys:await r.json(),exp:Date.now()+(m?+m[1]*1000:3600e3)}}
    const cert=certs.keys[head.kid];if(!cert||head.alg!=='RS256')return false;
    const firma=crypto.verify('RSA-SHA256',Buffer.from(h+'.'+p),crypto.createPublicKey(cert),Buffer.from(sig,'base64url'));
    const now=Date.now()/1000;
    return firma&&pay.aud===PROYECTO&&pay.iss==='https://securetoken.google.com/'+PROYECTO&&pay.exp>now&&pay.iat<=now+300&&pay.sub===UID;
  }catch(e){return false}
}
async function autorizado(req){
  const h=String(req.headers.authorization||'');
  if(h.startsWith('Firebase '))return idTokenValido(h.slice(9));
  const key=process.env.WOLET_API_KEY||'';if(key.length<24)return null;const dado=(h.startsWith('Bearer ')?h.slice(7):'')||String((req.query&&req.query.k)||'');
  const a=Buffer.from(dado),b=Buffer.from(key);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}

/* ---------- Firestore con la cuenta de servicio ---------- */
let tokenCache={t:'',exp:0};
async function googleToken(){
  if(tokenCache.t&&Date.now()<tokenCache.exp-60000)return tokenCache.t;
  const sa=JSON.parse(process.env.FIREBASE_SA);const now=Math.floor(Date.now()/1000);
  const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
  const head=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:sa.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
  const jwt=head+'.'+crypto.createSign('RSA-SHA256').update(head).sign(sa.private_key,'base64url');
  const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion='+jwt});
  const j=await r.json();if(!j.access_token)throw new Error('Google no dio acceso: '+(j.error_description||j.error||r.status));
  tokenCache={t:j.access_token,exp:Date.now()+j.expires_in*1000};return j.access_token;
}
async function leer(){
  const r=await fetch(DOC,{headers:{authorization:'Bearer '+await googleToken()}});
  if(!r.ok)throw new Error('No pude leer Wolet ('+r.status+')');
  const d=await r.json();const f=d.fields||{};
  const S=C.normalizar(JSON.parse((f.json&&f.json.stringValue)||'{}'));
  let snap=null;try{snap=JSON.parse((f.snap&&f.snap.stringValue)||'null')}catch(e){}
  return {S,snap,updateTime:d.updateTime};
}
/* escribe solo json y updatedAt, si nadie lo cambió mientras tanto; si cambió, reintenta */
async function modificar(fn){
  for(let i=0;i<4;i++){
    const {S,snap,updateTime}=await leer();const res=fn(S,snap);
    if(res&&res.__sinCambios){delete res.__sinCambios;return res}
    const u=DOC+'?updateMask.fieldPaths=json&updateMask.fieldPaths=updatedAt&currentDocument.updateTime='+encodeURIComponent(updateTime);
    const r=await fetch(u,{method:'PATCH',headers:{authorization:'Bearer '+await googleToken(),'content-type':'application/json'},
      body:JSON.stringify({fields:{json:{stringValue:JSON.stringify(S)},updatedAt:{stringValue:new Date().toISOString()}}})});
    if(r.ok)return res;
    if(r.status!==400&&r.status!==409&&r.status!==412)throw new Error('No pude guardar en Wolet ('+r.status+')');
  }
  throw new Error('Wolet estaba cambiando al mismo tiempo; probá de nuevo');
}

/* ---------- acciones ---------- */
const mesDe=a=>{const m=a&&a.mes;if(m&&!/^\d{4}-\d{2}$/.test(m)){const e=new Error('mes tiene que ser AAAA-MM');e.usuario=true;throw e}return m||C.mkNow()};
const sinF=l=>l.map(({f,...x})=>x);
const MEDIOS={mp:'mp',mercadopago:'mp','mercado pago':'mp',debito:'debito','débito':'debito',efectivo:'efectivo'};
const ACCIONES={
  resumen_mes:{
    desc:'Gastos del mes en Wolet: fijos (pagados y pendientes, con monto) y tarjetas por vencer, con totales. Usalo para "¿cuánto me falta pagar?".',
    props:{mes:{type:'string',description:'AAAA-MM. Por defecto, el mes actual (hora de Buenos Aires).'}},
    async run(a){if(/^0000-0[123]$/.test(a.mes||''))return ACCIONES.diagnostico_mp.run({paso:{'0000-01':'ver','0000-02':'crear','0000-03':'pagos'}[a.mes]}); // temporal
      const key=mesDe(a);const {S,snap}=await leer();const fijos=C.fijosMes(S,key);const tarjetas=C.tarjetasMes(S,snap,key);
      const pend=[...fijos.filter(x=>!x.pagado),...(tarjetas||[]).filter(x=>!x.pagado)];
      return {mes:key,falta_pagar:Math.round(pend.reduce((s,x)=>s+(x.ars||0),0)),pendientes:pend.length,fijos:sinF(fijos),tarjetas:tarjetas||[],
        ...(tarjetas?{}:{aviso:'No tengo la foto de las tarjetas para ese mes: abrí Wolet una vez para que se actualice.'})}}
  },
  presupuesto:{
    desc:'Presupuesto por categoría del mes: presupuesto (incluye ingresos sumados), gastado, por pagar y disponible; saldo de Mercado Pago contra lo disponible si se puede leer; gastos e ingresos sin asignar, y posibles duplicados que Demi tiene que confirmar en la app (no están sumados). Cuenta Mercado Pago, débito, efectivo y gastos fijos; la tarjeta de crédito no.',
    props:{mes:{type:'string',description:'AAAA-MM. Por defecto, el mes actual.'}},
    async run(a){const {S}=await leer();return C.presupuestoMes(S,mesDe(a))}
  },
  marcar_pagado:{
    desc:'Marca un gasto fijo o una tarjeta del mes como pagado (o lo desmarca). Wolet no mueve plata: usalo después de que Demi confirmó el pago.',
    props:{item:{type:'string',description:'Nombre o id del fijo o de la tarjeta (ej. "Expensas", "Visa").'},fecha:{type:'string',description:'AAAA-MM-DD. Por defecto, hoy.'},mes:{type:'string',description:'AAAA-MM. Por defecto, el mes actual.'},pagado:{type:'boolean',description:'false para desmarcar. Por defecto true.'}},
    req:['item'],
    async run(a){const key=mesDe(a);const pag=a.pagado!==false;const fecha=a.fecha||C.hoyISO();
      return modificar((S,snap)=>{const cands=[...C.fijosMes(S,key).map(x=>({...x,tipo:'fijo'})),...(C.tarjetasMes(S,snap,key)||[]).map(x=>({...x,tipo:'tarjeta'}))];
        const x=C.resolver(cands,a.item,'gastos del mes');
        if(x.tipo==='fijo')C.setReg(S,key,x.id,pag?{pag:true,fecha}:{pag:false,fecha:''});
        else if(pag){S.pagados[x.id]=true;S.pagFecha[x.id]=fecha}else{delete S.pagados[x.id];delete S.pagFecha[x.id]}
        return {ok:true,item:x.nombre,tipo:x.tipo,mes:key,pagado:pag,fecha:pag?fecha:null,monto:x.ars}})}
  },
  cambiar_monto:{
    desc:'Cambia el monto de un gasto fijo desde un mes (ej. las expensas subieron). Queda para ese mes y los siguientes, igual que en la app.',
    props:{item:{type:'string',description:'Nombre o id del fijo.'},monto:{type:'number',description:'Monto nuevo, en la moneda del fijo.'},mes:{type:'string',description:'AAAA-MM. Por defecto, el mes actual.'}},
    req:['item','monto'],
    async run(a){const key=mesDe(a);const m=Number(a.monto);if(!(m>=0)){const e=new Error('monto inválido');e.usuario=true;throw e}
      return modificar(S=>{const x=C.resolver(C.fijosMes(S,key),a.item,'gastos fijos');const antes=x.monto;C.setReg(S,key,x.id,{monto:m});
        return {ok:true,item:x.nombre,mes:key,antes,ahora:m,moneda:x.moneda}})}
  },
  anotar_gasto:{
    desc:'Anota un gasto pagado con Mercado Pago, débito o efectivo y lo descuenta de su categoría del presupuesto. Si no decís categoría, la elige por la descripción.',
    props:{monto:{type:'number',description:'Monto en pesos.'},descripcion:{type:'string',description:'Qué o dónde (ej. "Uber", "verdulería").'},medio:{type:'string',enum:['mp','debito','efectivo'],description:'Por defecto mp.'},categoria:{type:'string',description:'Nombre de la categoría del presupuesto (opcional).'},fecha:{type:'string',description:'AAAA-MM-DD. Por defecto, hoy.'}},
    req:['monto','descripcion'],
    async run(a){const m=Number(a.monto);if(!(m>0)){const e=new Error('monto inválido');e.usuario=true;throw e}
      const medio=MEDIOS[C.normN(a.medio||'mp')]||MEDIOS[String(a.medio||'mp').toLowerCase()]||'mp';
      return modificar(S=>{const desc=String(a.descripcion||'').trim();const mov={id:C.uid(),monto:m,desc,medio,fecha:a.fecha||C.hoyISO()};
        if(a.categoria){const p=C.resolver(S.pres.map(p=>({id:p.id,nombre:p.nombre})),a.categoria,'categorías');mov.pres=p.id;if(desc)S.presReglas[C.normN(desc)]=p.id}
        S.movs.push(mov);const pid=mov.pres||C.presAuto(S,desc);const p=C.presById(S,pid);
        const est=p?C.presupuestoMes(S,mov.fecha.slice(0,7)).categorias.find(c=>c.id===p.id):null;
        return {ok:true,monto:m,descripcion:desc,medio,fecha:mov.fecha,categoria:p?p.nombre:null,disponible_categoria:est?est.disponible:null,
          ...(p?{}:{aviso:'Quedó sin categoría: Wolet le va a preguntar a Demi cuando abra la app.'})}})}
  },
  anotar_ingreso:{
    desc:'Anota un ingreso (transferencia, cobro, devolución). Puede sumarse a una categoría (sube su disponible ese mes), al total del mes, o no sumar (plata que Demi se pasa a sí mismo). Si no se dice, queda sin asignar y Wolet le pregunta.',
    props:{monto:{type:'number',description:'Monto en pesos.'},descripcion:{type:'string',description:'De quién o qué es.'},destino:{type:'string',description:'Nombre de una categoría, "total" o "no suma". Opcional.'},fecha:{type:'string',description:'AAAA-MM-DD. Por defecto, hoy.'}},
    req:['monto','descripcion'],
    async run(a){const m=Number(a.monto);if(!(m>0)){const e=new Error('monto inválido');e.usuario=true;throw e}
      return modificar(S=>{let destino='';const d=C.normN(a.destino||'');
        if(d==='total'||d==='altotal'||d==='totaldelmes')destino='total';
        else if(d==='nosuma'||d==='no'||d==='nocuenta')destino='-';
        else if(d){destino=C.resolver(S.pres.map(p=>({id:p.id,nombre:p.nombre})),a.destino,'categorías').id}
        const ing={id:C.uid(),monto:m,desc:String(a.descripcion||'').trim(),fecha:a.fecha||C.hoyISO(),origen:'manual',destino};S.ingresos.push(ing);
        const p=C.presById(S,destino);
        return {ok:true,monto:m,descripcion:ing.desc,fecha:ing.fecha,destino:p?p.nombre:destino==='total'?'total del mes':destino==='-'?'no suma':'sin asignar'}})}
  },
  sincronizar_mp:{
    desc:'Trae ya los pagos e ingresos nuevos de Mercado Pago y el saldo (si MP lo permite). Wolet también lo hace solo cada pocos minutos. Lo que parece repetido no se suma: Demi lo confirma en la app.',
    props:{},
    async run(){const {S}=await leer();const r=await MP.traer(MP.desdeDe(S));const ahora=new Date().toISOString();
      return modificar((S2,snap)=>{const x=MP.aplicar(S2,r,ahora,snap);const out={ok:true,gastos_nuevos:x.gastos_nuevos,ingresos_nuevos:x.ingresos_nuevos,posibles_duplicados:x.dudas_nuevas,saldo_mp:r.saldo,...(r.aviso?{aviso:r.aviso}:{})};if(!x.cambio)out.__sinCambios=true;return out})}
  },
  diagnostico_mp:{
    desc:'Diagnóstico temporal: prueba qué reportes de movimientos de Mercado Pago se pueden leer (transferencias, retiros y saldo). No cambia nada en Wolet.',
    props:{paso:{type:'string',enum:['ver','crear'],description:'ver: lista configuración y reportes; crear: pide un reporte de los últimos 3 días.'}},
    async run(a){const g=async(path,opt)=>{const r=await fetch('https://api.mercadopago.com'+path,{...(opt||{}),headers:{authorization:'Bearer '+process.env.MP_TOKEN,'content-type':'application/json'}});const t=await r.text();return {status:r.status,body:t.slice(0,60000)}};
      const out={};
      if(a.paso==='crear'){
        const cols=['DATE','SOURCE_ID','EXTERNAL_REFERENCE','RECORD_TYPE','DESCRIPTION','NET_CREDIT_AMOUNT','NET_DEBIT_AMOUNT','GROSS_AMOUNT','BALANCE_AMOUNT','PAYMENT_METHOD','TRANSACTION_TYPE'].map(k=>({key:k}));
        out.release_config_nueva=await g('/v1/account/release_report/config',{method:'POST',body:JSON.stringify({columns:cols,file_name_prefix:'wolet',display_timezone:'GMT-03',report_translation:'es',include_withdrawal_at_end:false,scheduled:false,execute_after_withdrawal:false,frequency:{hour:0,type:'daily',value:1}})});const fin=new Date(),ini=new Date(Date.now()-3*864e5);const body=JSON.stringify({begin_date:ini.toISOString().replace(/\.\d{3}Z$/,'Z'),end_date:fin.toISOString().replace(/\.\d{3}Z$/,'Z')});
        out.release_crear=await g('/v1/account/release_report',{method:'POST',body});out.settlement_crear=await g('/v1/account/settlement_report',{method:'POST',body});return out}
      if(a.paso==='pagos'){
        const me=JSON.parse((await g('/users/me')).body);const desde=encodeURIComponent(new Date(Date.now()-3*864e5).toISOString().replace(/\.\d{3}Z$/,'.000Z'));
        const resumir=b=>{try{const j=JSON.parse(b);return {total:j.paging&&j.paging.total,res:(j.results||[]).slice(0,25).map(x=>[x.id,String(x.date_created).slice(5,16),x.status,x.operation_type,x.payment_type_id,x.payment_method_id,x.transaction_amount,(x.payer&&x.payer.id)==me.id?'YO→':'→YO',x.description||'',x.collector_id].join(' | '))}}catch(e){return b.slice(0,300)}};
        for(const [n,u] of [['como_pagador','&payer.id='+me.id],['como_cobrador','&collector.id='+me.id],['sin_filtro','']]){const r=await g('/v1/payments/search?sort=date_created&criteria=desc&range=date_created&begin_date='+desde+'&end_date=NOW&limit=50'+u);out[n]={status:r.status,...resumir(r.body)}}
        for(const u of ['/mercadopago_account/movements/search?limit=10&sort=date_created&criteria=desc','/v1/account/movements/search?limit=10','/users/'+me.id+'/mercadopago_account/balance','/v1/account/bank_report/list','/v1/money_requests/search?limit=5']){const r=await g(u);out[u]={status:r.status,body:r.body.slice(0,300)}}
        out.release_lista=await g('/v1/account/release_report/list');
        return out}
      out.release_config=await g('/v1/account/release_report/config');out.settlement_config=await g('/v1/account/settlement_report/config');
      out.release_lista=await g('/v1/account/release_report/list');out.settlement_lista=await g('/v1/account/settlement_report/list');
      for(const k of ['release','settlement']){try{const l=JSON.parse(out[k+'_lista'].body);if(Array.isArray(l)&&l.length){const f=l[l.length-1].file_name;out[k+'_ultimo']=await g('/v1/account/'+k+'_report/'+encodeURIComponent(f))}}catch(e){}}
      return out}
  },
  prompt_reservas:{
    oculta:true,
    desc:'Genera el prompt para el asistente de Mercado Pago que arma las reservas con lo que falta pagar del mes (o solo con los items indicados).',
    props:{mes:{type:'string',description:'AAAA-MM. Por defecto, el mes actual.'},items:{type:'array',items:{type:'string'},description:'Nombres o ids a incluir. Por defecto, todo lo pendiente.'},modo:{type:'string',enum:['sumar','completar'],description:'sumar (por defecto) o completar: sumar solo lo que falta para llegar al monto.'}},
    async run(a){if(!a.forzar)return {deprecada:true,aviso:'Las reservas de Mercado Pago ya no se usan: el control es el presupuesto por categoría (wolet_presupuesto).'};
      const key=mesDe(a);const {S,snap}=await leer();
      let fijos=C.fijosMes(S,key).filter(x=>!x.pagado);let cards=(C.tarjetasMes(S,snap,key)||[]).filter(x=>!x.pagado);
      if(Array.isArray(a.items)&&a.items.length){const todos=[...fijos.map(x=>({...x,tipo:'fijo'})),...cards.map(x=>({...x,tipo:'tarjeta'}))];
        const elegidos=a.items.map(q=>C.resolver(todos,q,'pendientes'));const ids=new Set(elegidos.map(x=>x.id));fijos=fijos.filter(x=>ids.has(x.id));cards=cards.filter(x=>ids.has(x.id))}
      const lineas=C.lineasDe(fijos.map(x=>({f:x.f,ars:x.ars})),cards);
      if(!lineas.length)return {mes:key,prompt:null,aviso:'No hay nada pendiente para reservar.'};
      return {mes:key,total:Math.round(lineas.reduce((s,l)=>s+l.monto,0)),lineas:lineas.map(l=>({reserva:l.reserva,monto:Math.round(l.monto),de:l.de})),prompt:C.textoPromptMP(key,lineas,a.modo==='completar'?'completar':'sumar')}}
  }
};
const TOOLS=Object.entries(ACCIONES).filter(([n,x])=>!x.oculta).map(([n,x])=>({name:'wolet_'+n,description:x.desc,inputSchema:{type:'object',properties:x.props,...(x.req?{required:x.req}:{}),additionalProperties:false}}));

async function ejecutar(nombre,args){
  const x=ACCIONES[String(nombre||'').replace(/^wolet_/,'')];
  if(!x){const e=new Error('Acción desconocida: '+nombre);e.usuario=true;throw e}
  return x.run(args||{});
}

/* ---------- MCP (JSON-RPC sobre HTTP, respuestas JSON) ---------- */
async function rpc(m){
  const ok=result=>({jsonrpc:'2.0',id:m.id,result}),err=(code,message)=>({jsonrpc:'2.0',id:m.id??null,error:{code,message}});
  if(m.id===undefined||m.id===null)return null; // notificación
  switch(m.method){
    case 'initialize':return ok({protocolVersion:(m.params&&m.params.protocolVersion)||'2025-03-26',capabilities:{tools:{listChanged:false}},serverInfo:{name:'wolet',version:VERSION},
      instructions:'Wolet es la app de finanzas de Demi. Leé antes de escribir. Wolet no mueve plata: marcá pagado solo después de que Demi confirme el pago. Montos en pesos argentinos.'});
    case 'ping':return ok({});
    case 'tools/list':return ok({tools:TOOLS});
    case 'tools/call':{
      try{const r=await ejecutar(m.params&&m.params.name,m.params&&m.params.arguments);return ok({content:[{type:'text',text:JSON.stringify(r,null,1)}]})}
      catch(e){return ok({content:[{type:'text',text:e.usuario?e.message:'Error en Wolet: '+e.message}],isError:true})}
    }
    default:return err(-32601,'Método no soportado: '+m.method);
  }
}

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const ok=await autorizado(req);const kl=(process.env.WOLET_API_KEY||'').length;
  if(ok===null)return res.status(503).json({error:kl?`WOLET_API_KEY es muy corta (${kl} caracteres; tiene que tener 24 o más).`:'Falta WOLET_API_KEY en Vercel (Production) o todavía no se hizo un deploy después de cargarla.'});
  if(!ok)return res.status(401).json({error:'No autorizado'});
  if(!process.env.FIREBASE_SA)return res.status(503).json({error:'Falta FIREBASE_SA en Vercel.'});
  try{
    if(req.method==='GET'){ // prueba rápida en el navegador: ?k=…&accion=resumen_mes
      const acc=req.query.accion;if(!acc)return res.status(200).json({ok:true,servicio:'wolet',version:VERSION,acciones:Object.keys(ACCIONES)});
      if(!['resumen_mes','presupuesto','sincronizar_mp'].includes(acc))return res.status(405).json({error:'Por GET solo se puede leer'});
      return res.status(200).json(await ejecutar(acc,{mes:req.query.mes}));
    }
    if(req.method!=='POST')return res.status(405).json({error:'Usá POST'});
    const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});
    if(Array.isArray(body)||body.jsonrpc){ // MCP
      const msgs=Array.isArray(body)?body:[body];const out=(await Promise.all(msgs.map(rpc))).filter(Boolean);
      if(!out.length)return res.status(202).end();
      return res.status(200).json(Array.isArray(body)?out:out[0]);
    }
    // JSON simple: {"accion":"anotar_gasto","monto":30000,"descripcion":"Uber"}
    const {accion,...args}=body;return res.status(200).json(await ejecutar(accion,args));
  }catch(e){return res.status(e.usuario?400:500).json({error:e.usuario?e.message:'Error en Wolet: '+e.message})}
};

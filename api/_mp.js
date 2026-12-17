// Wolet · Mercado Pago: trae pagos (gastos) e ingresos de la cuenta de Demi, con el token MP_TOKEN de Vercel.
const C=require('./_core');
async function mpGet(path){
  const r=await fetch('https://api.mercadopago.com'+path,{headers:{authorization:'Bearer '+process.env.MP_TOKEN}});
  let j={};try{j=JSON.parse(await r.text())}catch(e){}
  return {ok:r.ok,status:r.status,j};
}
const usuario=m=>{const e=new Error(m);e.usuario=true;return e};
const dia=x=>{const d=new Date(x);return isNaN(d)?String(x||'').slice(0,10):new Date(d-3*36e5).toISOString().slice(0,10)}; // fecha de Argentina (MP manda la hora en -04:00)
const isoDe=x=>{const d=new Date(x);return isNaN(d)?undefined:d.toISOString()};
/* desde: ISO con hora. Devuelve {gastos, ingresos, saldo, aviso} sin tocar Wolet */
async function traer(desde){
  if(!process.env.MP_TOKEN)throw usuario('Falta MP_TOKEN en Vercel: todavía no está conectado Mercado Pago.');
  const me=await mpGet('/users/me');
  if(!me.ok)throw usuario(`Mercado Pago rechazó el token (${me.status}). Revisá MP_TOKEN en Vercel.`);
  const id=String(me.j.id);
  const q=extra=>`/v1/payments/search?sort=date_created&criteria=desc&range=date_created&begin_date=${encodeURIComponent(desde)}&end_date=NOW&limit=100${extra}`;
  const [pag,cob]=await Promise.all([mpGet(q('&payer.id='+id)),mpGet(q('&collector.id='+id))]);
  const avisos=[];const todos=new Map();
  [pag,cob].forEach(r=>{if(r.ok)(r.j.results||[]).forEach(x=>todos.set(String(x.id),x));});
  if(!pag.ok)avisos.push(`MP no me deja ver tus pagos (${pag.status})`);
  if(!cob.ok)avisos.push(`MP no me deja ver tus cobros (${cob.status})`);
  const mios=new Set(pag.ok?(pag.j.results||[]).map(x=>String(x.id)):[]); // cuando paga Demi, MP manda vacíos el pagador y el cobrador
  const gastos=[],ingresos=[];
  todos.forEach(x=>{
    if(x.status!=='approved'||x.operation_type==='partition_transfer')return; // partition_transfer: plata que va y viene de las reservas
    const payer=String((x.payer&&x.payer.id)||''),collector=String(x.collector_id||(x.collector&&x.collector.id)||'');
    const cuando=x.date_approved||x.date_created;const fecha=dia(cuando),creado=isoDe(cuando);
    if((payer===id||(!payer&&mios.has(String(x.id))))&&collector!==id){
      if(x.operation_type==='account_fund')return; // es plata que entra; si no vino como cobro, no la cuento como gasto
      if(x.payment_type_id==='credit_card')return; // con tarjeta de crédito: va al resumen, no al presupuesto
      gastos.push({mpId:String(x.id),monto:Number(x.transaction_amount)||0,desc:x.description||x.statement_descriptor||(x.collector&&x.collector.nickname)||'Pago con Mercado Pago',fecha,creado});
    }else if(collector===id&&(payer!==id||x.operation_type==='account_fund')){ // account_fund: transferencia que llega al CVU; MP pone a Demi también como pagador
      const neto=x.transaction_details&&x.transaction_details.net_received_amount;
      const nombre=x.payer&&[x.payer.first_name,x.payer.last_name].filter(Boolean).join(' ');
      ingresos.push({mpId:String(x.id),monto:Number(neto||x.transaction_amount)||0,desc:x.operation_type==='account_fund'?'Transferencia recibida':x.description||nombre||'Ingreso en Mercado Pago',fecha,creado});
    }
  });
  return {gastos:gastos.filter(g=>g.monto>0),ingresos:ingresos.filter(i=>i.monto>0),aviso:avisos.join(' · ')};
}
/* ---------- reporte "dinero disponible": de ahí salen el saldo y las transferencias a cuentas bancarias, que la búsqueda de pagos no trae.
   MP tarda unos minutos en armarlo: en una sincronización se pide y en otra posterior se lee ---------- */
const REP='/v1/account/release_report';
const CADA=3*36e5,CADA_FORZADO=10*6e4;
/* el nombre del archivo termina con la hora de Argentina en que se armó (date_created viene con la zona mal) */
function horaArchivo(n){const m=String(n||'').match(/(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})\.csv$/);return m?isoDe(`${m[1]}T${m[2]}:${m[3]}:${m[4]}-03:00`)||'':''}
function leerCSV(txt){
  const l=String(txt||'').split(/\r?\n/).filter(Boolean);const cab=(l.shift()||'').replace(/^\uFEFF/,'').split(';');
  if(!['DATE','SOURCE_ID','DESCRIPTION','NET_CREDIT_AMOUNT','NET_DEBIT_AMOUNT','BALANCE_AMOUNT'].every(c=>cab.includes(c)))return null;
  const filas=l.map(x=>{const v=x.split(';');const o={};cab.forEach((c,i)=>o[c]=v[i]||'');return o});
  const n=x=>Number(x)||0;const conFecha=filas.filter(f=>f.DATE),total=filas.find(f=>!f.DATE);
  const ult=conFecha[conFecha.length-1];if(!ult||!total)return null;
  const saldo=n(ult.BALANCE_AMOUNT);
  if(Math.abs(saldo-(n(total.NET_CREDIT_AMOUNT)-n(total.NET_DEBIT_AMOUNT)))>1)return null; // el total no cierra: no lo uso
  const g=new Map();
  conFecha.forEach(f=>{if(f.DESCRIPTION!=='payout'||!f.SOURCE_ID)return;const x=g.get(f.SOURCE_ID)||{monto:0,cuando:f.DATE};x.monto+=n(f.NET_DEBIT_AMOUNT)-n(f.NET_CREDIT_AMOUNT);g.set(f.SOURCE_ID,x)});
  const gastos=[...g].filter(([,x])=>x.monto>0).map(([id,x])=>({mpId:id,monto:Math.round(x.monto*100)/100,desc:'Transferencia a una cuenta',fecha:dia(x.cuando),creado:isoDe(x.cuando)}));
  return {saldo,fecha:isoDe(ult.DATE),gastos};
}
/* lee el último reporte si es nuevo y pide otro si hace falta. Nunca corta la sincronización de pagos */
async function reporte(S,forzar){
  const R=S.mpRep||{};const out={gastos:[],saldo:null,rep:{...R},pedido:false,aviso:''};
  try{
    const l=await mpGet(REP+'/list');if(!l.ok||!Array.isArray(l.j))throw new Error('lista '+l.status);
    const u=l.j.filter(x=>x.status==='enabled').map(x=>({n:x.file_name,t:horaArchivo(x.file_name)})).filter(x=>x.t).sort((a,b)=>b.t.localeCompare(a.t))[0];
    if(u&&u.t>(R.leido||'')){
      const r=await fetch('https://api.mercadopago.com'+REP+'/'+encodeURIComponent(u.n),{headers:{authorization:'Bearer '+process.env.MP_TOKEN}});
      if(!r.ok)throw new Error('archivo '+r.status);
      const d=leerCSV(await r.text());out.rep.leido=u.t;if(!d)throw new Error('formato');
      out.gastos=d.gastos;out.saldo={monto:d.saldo,fecha:d.fecha,visto:u.t};
    }
    const hace=Date.now()-new Date(R.pedido||0);
    if(hace>(forzar?CADA_FORZADO:CADA)){
      out.rep.pedido=new Date().toISOString();const f=ms=>new Date(ms).toISOString().replace(/\.\d{3}Z$/,'Z');
      const r=await fetch('https://api.mercadopago.com'+REP,{method:'POST',headers:{authorization:'Bearer '+process.env.MP_TOKEN,'content-type':'application/json'},body:JSON.stringify({begin_date:f(Date.now()-3*864e5),end_date:f(Date.now())})});
      if(!r.ok)throw new Error('pedido '+r.status);
      out.pedido=true;
    }
  }catch(e){out.aviso='No pude actualizar el saldo de MP ('+e.message+')'}
  return out;
}
/* posibles duplicados: lo que llega de MP se parece a algo ya anotado (a mano, como diferencia de saldo, o un fijo o tarjeta ya pagados) */
const DIAS_DUP=3;
const difDias=(a,b)=>Math.abs(new Date(a+'T00:00:00Z')-new Date(b+'T00:00:00Z'))/864e5;
const montoParecido=(a,b)=>Math.abs(a-b)<=Math.max(1,b*0.01); // 1%: a mano se suele redondear
function parecido(S,snap,tipo,x,usados){
  const cands=[];
  (tipo==='gasto'?S.movs:S.ingresos).forEach(m=>{if(!m.mpId&&m.fecha)cands.push({tipo:tipo==='gasto'?'mov':'ing',id:m.id,desc:m.desc||'',monto:m.monto,fecha:m.fecha.slice(0,10)})});
  if(tipo==='gasto'){
    const k=x.fecha.slice(0,7);
    const yaVinculado=c=>S.movs.some(m=>m.pagoDe===c.id&&m.fecha&&difDias(m.fecha.slice(0,10),c.fecha)<=DIAS_DUP);
    [C.mkAdd(k,-1),k,C.mkAdd(k,1)].forEach(key=>{
      const pagados=[...C.fijosMes(S,key).map(f=>({...f,tipo:'fijo'})),...(C.tarjetasMes(S,snap,key)||[]).map(c=>({...c,tipo:'card'}))];
      pagados.forEach(f=>{if(!f.pagado||!f.fecha)return;const c={tipo:f.tipo,id:f.id,key,desc:f.nombre,monto:f.ars,fecha:f.fecha.slice(0,10)};if(!yaVinculado(c))cands.push(c)});
    });
  }
  const clave=c=>c.tipo+':'+c.id+':'+(c.key||'');
  const ok=cands.filter(c=>!usados.has(clave(c))&&montoParecido(c.monto,x.monto)&&difDias(c.fecha,x.fecha)<=DIAS_DUP)
    .sort((a,b)=>difDias(a.fecha,x.fecha)-difDias(b.fecha,x.fecha)||Math.abs(a.monto-x.monto)-Math.abs(b.monto-x.monto));
  if(!ok.length)return null;
  usados.add(clave(ok[0]));return ok[0];
}
/* aplica lo traído al estado de Wolet. Devuelve qué cambió.
   Lo que puede estar repetido queda en S.mpDudas y no cuenta hasta que Demi diga en la app si es lo mismo */
function aplicar(S,r,ahoraISO,snap,rp){
  S.mpDudas=S.mpDudas||[];
  const vistos=new Set([...S.movs,...S.ingresos,...S.mpDudas].map(x=>x.mpId).concat(S.mpOmit||[]).filter(Boolean)); // mpOmit: lo que Demi borró, para que no vuelva
  const usados=new Set(S.mpDudas.map(d=>d.con.tipo+':'+d.con.id+':'+(d.con.key||'')));
  let g=0,i=0,du=0;
  const duda=(tipo,x)=>{const con=parecido(S,snap,tipo,x,usados);if(!con)return false;S.mpDudas.push({tipo,mpId:x.mpId,monto:x.monto,desc:x.desc,fecha:x.fecha,creado:x.creado,con});du++;return true};
  [...r.gastos,...(rp?rp.gastos:[])].forEach(x=>{if(vistos.has(x.mpId))return;vistos.add(x.mpId);if(duda('gasto',x))return;S.movs.push({id:C.uid(),mpId:x.mpId,monto:x.monto,desc:x.desc,medio:'mp',fecha:x.fecha,creado:x.creado});g++});
  r.ingresos.forEach(x=>{if(vistos.has(x.mpId))return;vistos.add(x.mpId);if(duda('ingreso',x))return;S.ingresos.push({id:C.uid(),mpId:x.mpId,monto:x.monto,desc:x.desc,fecha:x.fecha,creado:x.creado,origen:'mp',destino:''});i++});
  /* fecha: último movimiento que incluye ese saldo; visto: cuándo lo informó MP. Un saldo cargado a mano después no se pisa */
  const sa=rp&&rp.saldo;const saldoCambio=!!sa&&(!S.mpSaldo||sa.visto>(S.mpSaldo.visto||S.mpSaldo.fecha));
  if(saldoCambio)S.mpSaldo=sa;
  const aviso=[r.aviso,rp&&rp.aviso].filter(Boolean).join(' · ');
  const repCambio=!!rp&&JSON.stringify(rp.rep)!==JSON.stringify(S.mpRep||{});if(repCambio)S.mpRep=rp.rep;
  const viejo=!S.mpSync||Date.now()-new Date(S.mpSync.fecha)>15*60*1000||(S.mpSync.aviso||'')!==aviso;
  S.mpSync={fecha:ahoraISO,aviso};S.mpDesde=ahoraISO;
  return {gastos_nuevos:g,ingresos_nuevos:i,dudas_nuevas:du,aviso,cambio:!!(g||i||du||saldoCambio||repCambio||viejo)};
}
/* desde cuándo buscar: 2 días antes de la última vez (pagos que se aprueban tarde); la primera vez, desde el 1 de este mes */
function desdeDe(S){
  if(S.mpDesde){const d=new Date(new Date(S.mpDesde)-2*864e5);return d.toISOString().replace('Z','+00:00').replace(/\.\d{3}/,'.000')}
  const k=C.mkNow();return k+'-01T00:00:00.000-03:00';
}
module.exports={traer,reporte,leerCSV,horaArchivo,aplicar,desdeDe};

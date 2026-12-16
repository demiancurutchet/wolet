// Wolet · Mercado Pago: trae pagos (gastos) e ingresos de la cuenta de Demi y el saldo, con el token MP_TOKEN de Vercel.
const C=require('./_core');
async function mpGet(path){
  const r=await fetch('https://api.mercadopago.com'+path,{headers:{authorization:'Bearer '+process.env.MP_TOKEN}});
  let j={};try{j=JSON.parse(await r.text())}catch(e){}
  return {ok:r.ok,status:r.status,j};
}
const usuario=m=>{const e=new Error(m);e.usuario=true;return e};
const dia=x=>String(x||'').slice(0,10);
/* desde: ISO con hora. Devuelve {gastos, ingresos, saldo, aviso} sin tocar Wolet */
async function traer(desde){
  if(!process.env.MP_TOKEN)throw usuario('Falta MP_TOKEN en Vercel: todavía no está conectado Mercado Pago.');
  const me=await mpGet('/users/me');
  if(!me.ok)throw usuario(`Mercado Pago rechazó el token (${me.status}). Revisá MP_TOKEN en Vercel.`);
  const id=String(me.j.id);
  const q=extra=>`/v1/payments/search?sort=date_created&criteria=desc&range=date_created&begin_date=${encodeURIComponent(desde)}&end_date=NOW&limit=100${extra}`;
  const [pag,cob,bal]=await Promise.all([mpGet(q('&payer.id='+id)),mpGet(q('&collector.id='+id)),mpGet('/users/'+id+'/mercadopago_account/balance')]);
  const avisos=[];const todos=new Map();
  [pag,cob].forEach(r=>{if(r.ok)(r.j.results||[]).forEach(x=>todos.set(String(x.id),x));});
  if(!pag.ok)avisos.push(`MP no me deja ver tus pagos (${pag.status})`);
  if(!cob.ok)avisos.push(`MP no me deja ver tus cobros (${cob.status})`);
  const gastos=[],ingresos=[];
  todos.forEach(x=>{
    if(x.status!=='approved')return;
    const payer=String((x.payer&&x.payer.id)||''),collector=String(x.collector_id||(x.collector&&x.collector.id)||'');
    const fecha=dia(x.date_approved||x.date_created);
    if(payer===id&&collector!==id){
      if(x.payment_type_id==='credit_card')return; // con tarjeta de crédito: va al resumen, no al presupuesto
      gastos.push({mpId:String(x.id),monto:Number(x.transaction_amount)||0,desc:x.description||x.statement_descriptor||(x.collector&&x.collector.nickname)||'Pago con Mercado Pago',fecha});
    }else if(collector===id&&payer!==id){
      const neto=x.transaction_details&&x.transaction_details.net_received_amount;
      const nombre=x.payer&&[x.payer.first_name,x.payer.last_name].filter(Boolean).join(' ');
      ingresos.push({mpId:String(x.id),monto:Number(neto||x.transaction_amount)||0,desc:x.description||nombre||'Ingreso en Mercado Pago',fecha});
    }
  });
  let saldo=null;
  if(bal.ok){const b=bal.j;const v=b.available_balance!=null?b.available_balance:b.total_amount;if(typeof v==='number')saldo=v}
  return {gastos:gastos.filter(g=>g.monto>0),ingresos:ingresos.filter(i=>i.monto>0),saldo,aviso:avisos.join(' · ')};
}
/* aplica lo traído al estado de Wolet. Devuelve qué cambió */
function aplicar(S,r,ahoraISO){
  const vistos=new Set([...S.movs,...S.ingresos].map(x=>x.mpId).filter(Boolean));
  let g=0,i=0;
  r.gastos.forEach(x=>{if(vistos.has(x.mpId))return;vistos.add(x.mpId);S.movs.push({id:C.uid(),mpId:x.mpId,monto:x.monto,desc:x.desc,medio:'mp',fecha:x.fecha});g++});
  r.ingresos.forEach(x=>{if(vistos.has(x.mpId))return;vistos.add(x.mpId);S.ingresos.push({id:C.uid(),mpId:x.mpId,monto:x.monto,desc:x.desc,fecha:x.fecha,origen:'mp',destino:''});i++});
  const saldoCambio=r.saldo!=null&&(!S.mpSaldo||S.mpSaldo.monto!==r.saldo);
  if(r.saldo!=null)S.mpSaldo={monto:r.saldo,fecha:ahoraISO};
  const viejo=!S.mpSync||Date.now()-new Date(S.mpSync.fecha)>15*60*1000||(S.mpSync.aviso||'')!==r.aviso;
  S.mpSync={fecha:ahoraISO,aviso:r.aviso};S.mpDesde=ahoraISO;
  return {gastos_nuevos:g,ingresos_nuevos:i,cambio:!!(g||i||saldoCambio||viejo)};
}
/* desde cuándo buscar: 2 días antes de la última vez (pagos que se aprueban tarde); la primera vez, desde el 1 de este mes */
function desdeDe(S){
  if(S.mpDesde){const d=new Date(new Date(S.mpDesde)-2*864e5);return d.toISOString().replace('Z','+00:00').replace(/\.\d{3}/,'.000')}
  const k=C.mkNow();return k+'-01T00:00:00.000-03:00';
}
module.exports={traer,aplicar,desdeDe};

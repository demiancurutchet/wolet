// Wolet · lógica compartida del conector (misma lógica que index.html para fijos, presupuesto y reservas MP).
// Las tarjetas salen de la "foto" que guarda la app (snap), porque sus montos estimados dependen de todo el historial.
const MESES_L=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const nf=new Intl.NumberFormat('es-AR',{maximumFractionDigits:0});
const normN=x=>String(x||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]/g,'');
const normW=x=>' '+String(x||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,' ').trim()+' ';
const mk=(y,m)=>y+'-'+String(m+1).padStart(2,'0');
const mkAdd=(key,n)=>{const [y,m]=key.split('-').map(Number);const d=new Date(y,m-1+n,1);return mk(d.getFullYear(),d.getMonth())};
const mkLabel=key=>{const [y,m]=key.split('-').map(Number);return MESES_L[m-1].replace(/^./,c=>c.toUpperCase())+' '+y};
const ahoraAR=()=>new Date(new Date().toLocaleString('en-US',{timeZone:'America/Argentina/Buenos_Aires'}));
const hoyISO=()=>{const d=ahoraAR();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const mkNow=()=>{const d=ahoraAR();return mk(d.getFullYear(),d.getMonth())};
const fmtMP=n=>'$'+nf.format(Math.round(n));
const pesos=n=>(Math.round(n)<0?'-':'')+'$ '+nf.format(Math.abs(Math.round(n)));
const uid=()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);

function normalizar(S){
  S.fijos=S.fijos||[];S.tarjetas=S.tarjetas||[];S.mes=S.mes||{};S.pagados=S.pagados||{};S.pagFecha=S.pagFecha||{};
  S.movs=S.movs||[];S.ingresos=S.ingresos||[];S.mpDudas=S.mpDudas||[];S.presReglas=S.presReglas||{};S.pres=S.pres||[];S.tc=S.tc||1;
  return S;
}
const enTarjeta=(S,f)=>S.tarjetas.some(t=>t.id===f.medio);
const conceptos=(S,key)=>S.fijos.filter(f=>!enTarjeta(S,f)&&(!f.desdeMes||key>=f.desdeMes)&&(!f.hastaMes||key<=f.hastaMes)).sort((a,b)=>(a.orden??99)-(b.orden??99));
const regMes=(S,key,id)=>(S.mes[key]&&S.mes[key][id])||null;
function montoMes(S,f,key){for(let i=0,k=key;i<36;i++,k=mkAdd(k,-1)){const r=regMes(S,k,f.id);if(r&&r.monto!=null)return r.monto}return f.monto}
const arsMes=(S,f,key)=>f.moneda==='USD'?montoMes(S,f,key)*S.tc:montoMes(S,f,key);
function setReg(S,key,id,patch){const m=S.mes[key]=S.mes[key]||{};m[id]=Object.assign({},m[id],patch)}

function fijosMes(S,key){
  return conceptos(S,key).map(f=>{const r=regMes(S,key,f.id)||{};return {id:f.id,nombre:f.nombre,monto:montoMes(S,f,key),moneda:f.moneda||'ARS',ars:Math.round(arsMes(S,f,key)),pagado:!!r.pag,fecha:r.fecha||null,medio:f.medio||null,f}});
}
function tarjetasMes(S,snap,key){
  const l=(snap&&snap.meses&&snap.meses[key])||null;if(!l)return null;
  return l.map(c=>({id:c.kk,nombre:c.tarjeta,ars:c.ars,usd:c.usd,vence:c.vence,estimado:!c.real,pagado:!!S.pagados[c.kk],fecha:S.pagFecha[c.kk]||null,k:c.k}));
}

/* ---------- reservas de Mercado Pago ---------- */
function reservaDe(f){
  if(f.reserva)return f.reserva;const n=normN(f.nombre);
  if(/^(carne|verdura)/.test(n))return 'Carne y verdura';
  if(/^(gas|agua|luz)$/.test(n))return 'Servicios';
  if(/^(psico|terapia)/.test(n))return 'Terapia';
  return f.nombre;
}
const ALIAS_MP={'Weed':['Wid','Weed'],'Terapia':['Psico','Psicóloga','Terapia'],'Servicios':['Gas, agua y luz','Servicios'],'Carne y verdura':['Carne','Verdulería'],'Supermercado':['Súper','Super'],'Fútbol':['Futbol'],'SUBE':['Transporte']};
function lineasDe(items,cards){
  const g=new Map();
  items.filter(i=>i.ars>0).forEach(i=>{const nom=reservaDe(i.f);const x=g.get(nom)||{reserva:nom,monto:0,de:[]};x.monto+=i.ars;x.de.push(i.f.nombre);g.set(nom,x)});
  const out=[...g.values()].map(x=>({...x,tipo:'gasto',on:true}));
  cards.filter(c=>c.ars>0).forEach(c=>out.push({reserva:'Tarjeta '+c.nombre.replace(/\s*\d{4}$/,''),monto:c.ars,de:['Resumen de '+MESES_L[(c.k%12+12)%12]+(c.estimado?' (estimado)':'')],tipo:'tarjeta',on:true}));
  return out;
}
function textoPromptMP(key,lineas,modo){
  const on=lineas.filter(l=>l.on);const tot=on.reduce((a,l)=>a+l.monto,0);
  const alias=on.map(l=>ALIAS_MP[l.reserva]?`"${l.reserva}" puede llamarse ${ALIAS_MP[l.reserva].filter(a=>a!==l.reserva).map(a=>'"'+a+'"').join(' o ')}`:null).filter(Boolean);
  return `Quiero organizar mis reservas para los gastos de ${mkLabel(key).toLowerCase()}.

Para cada línea de la lista:
1. Buscá la reserva con ese nombre. Si no está, fijate si hay una con un nombre parecido o abreviado y usá esa${alias.length?' (por ejemplo: '+alias.join('; ')+')':''}.
2. Si no hay ninguna parecida, creala con el nombre de la lista.
3. ${modo==='completar'?'Mirá cuánto tiene ahora y sumá solo lo que falta para llegar al monto. Si ya tiene ese monto o más, no sumes nada.':'Sumá el monto indicado.'}

${on.map(l=>modo==='completar'?`* Dejar la reserva "${l.reserva}" con ${fmtMP(l.monto)}`:`* Sumar ${fmtMP(l.monto)} a la reserva "${l.reserva}"`).join('\n')}

Total: ${fmtMP(tot)}.
Antes de mover plata, mostrame qué vas a hacer en cada reserva (cuál usás, cuál creás y cuánto sumás) y esperá a que te confirme.`;
}

/* ---------- presupuesto (MP, débito, efectivo y gastos fijos; la tarjeta no cuenta) ---------- */
const presById=(S,id)=>S.pres.find(p=>p.id===id);
/* nombres que MP repite para cosas distintas: no sirven para reconocer la categoría */
const GENERICAS=new Set(['varios','transferenciaaunacuenta','pagoconmercadopago','salioplataquenoidentifique']);
function presAuto(S,txt){
  if(!String(txt||'').trim()||GENERICAS.has(normN(txt)))return '';
  const r=S.presReglas[normN(txt)];if(r&&presById(S,r))return r;
  const w=normW(txt);
  for(const p of S.pres){const ks=[...String(p.claves||'').split(/[\s,]+/),...normW(p.nombre).trim().split(' ')].map(k=>normW(k).trim()).filter(k=>k.length>1);
    if(ks.some(k=>w.includes(' '+k+' ')))return p.id}
  return '';
}
function presOf(S,item,txt){if(item.pres==='-')return '-';if(item.pres&&presById(S,item.pres))return item.pres;return presAuto(S,txt)}
const presAj=(S,key,id)=>((S.presAj||{})[key]||{})[id]||0;
function presupuestoMes(S,key){
  const movs=[];
  conceptos(S,key).forEach(f=>{const r=regMes(S,key,f.id)||{};const a=arsMes(S,f,key);if(!a)return;movs.push({desc:f.nombre,ars:a,pres:presOf(S,f,f.nombre),pendiente:!r.pag})});
  S.movs.forEach(m=>{if(!m.fecha||m.fecha.slice(0,7)!==key)return;movs.push({desc:m.desc||'Gasto',ars:m.monto,pres:presOf(S,m,m.desc||''),pendiente:false})});
  const ings=S.ingresos.filter(i=>i.fecha&&i.fecha.slice(0,7)===key);
  const cats=S.pres.map(p=>{const l=movs.filter(m=>m.pres===p.id);const gastado=l.filter(m=>!m.pendiente).reduce((a,m)=>a+m.ars,0);const pendiente=l.filter(m=>m.pendiente).reduce((a,m)=>a+m.ars,0);
    const ing=ings.filter(i=>i.destino===p.id).reduce((a,i)=>a+i.monto,0);const monto=(p.monto||0)+presAj(S,key,p.id)+ing;
    return {categoria:p.nombre,id:p.id,presupuesto:Math.round(monto),ingresos:Math.round(ing),gastado:Math.round(gastado),por_pagar:Math.round(pendiente),disponible:Math.round(monto-gastado-pendiente),pasada:!!monto&&monto-gastado-pendiente<0}});
  const sin=movs.filter(m=>!m.pres);
  const libre=ings.filter(i=>i.destino==='total').reduce((a,i)=>a+i.monto,0);
  const ingSin=ings.filter(i=>!i.destino||(i.destino!=='total'&&i.destino!=='-'&&!presById(S,i.destino)));
  const total=cats.reduce((a,c)=>a+c.presupuesto,0)+libre,g=cats.reduce((a,c)=>a+c.gastado,0),pe=cats.reduce((a,c)=>a+c.por_pagar,0);
  const disp=cats.reduce((a,c)=>a+Math.max(0,c.disponible),0)+libre;
  const saldo=S.mpSaldo&&key===mkNow()?{saldo_mp:Math.round(S.mpSaldo.monto),saldo_fecha:S.mpSaldo.visto||S.mpSaldo.fecha,diferencia:Math.round(S.mpSaldo.monto-disp)}:{};
  return {mes:key,total:Math.round(total),gastado:Math.round(g),por_pagar:Math.round(pe),disponible:Math.round(total-g-pe),disponible_en_categorias:Math.round(disp),...saldo,
    ingresos_libres:Math.round(libre),categorias:cats,sin_categoria:sin.map(m=>({descripcion:m.desc,monto:Math.round(m.ars)})),ingresos_sin_asignar:ingSin.map(i=>({descripcion:i.desc,monto:Math.round(i.monto),fecha:i.fecha})),
    posibles_duplicados:(S.mpDudas||[]).filter(d=>d.fecha.slice(0,7)===key).map(d=>({tipo:d.tipo,descripcion:d.desc,monto:Math.round(d.monto),fecha:d.fecha,se_parece_a:d.con.desc}))};
}

/* busca un fijo o tarjeta por id o por nombre (exacto, después parcial) */
function resolver(cands,q,que){
  const n=normN(q);let m=cands.filter(c=>c.id===q);
  if(!m.length)m=cands.filter(c=>normN(c.nombre)===n);
  if(!m.length&&n)m=cands.filter(c=>normN(c.nombre).includes(n)||n.includes(normN(c.nombre)));
  if(m.length===1)return m[0];
  const err=new Error(m.length?`"${q}" coincide con varios ${que}: ${m.map(c=>c.nombre).join(', ')}. Decime cuál.`:`No encontré "${q}" entre los ${que}. Opciones: ${cands.map(c=>c.nombre).join(', ')}.`);
  err.usuario=true;throw err;
}

module.exports={MESES_L,normN,mkNow,mkAdd,mkLabel,hoyISO,pesos,uid,normalizar,conceptos,regMes,montoMes,setReg,fijosMes,tarjetasMes,lineasDe,textoPromptMP,presById,presAuto,presupuestoMes,resolver};

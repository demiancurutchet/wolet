// Wolet · Mercado Pago. El token se guarda en Propiedades del script como MP_TOKEN (lo pega Demi, nunca va en el código).
function mpGet_(u){
  const tok=PropertiesService.getScriptProperties().getProperty('MP_TOKEN');
  if(!tok)throw new Error('Falta MP_TOKEN en Configuración del proyecto > Propiedades del script');
  const r=UrlFetchApp.fetch('https://api.mercadopago.com'+u,{headers:{Authorization:'Bearer '+tok},muteHttpExceptions:true});
  return [r.getResponseCode(),r.getContentText()];
}
// Prueba qué se puede leer de la cuenta. Solo escribe en el registro de ejecución.
function probarMP(){
  const [c0,me]=mpGet_('/users/me');const yo=JSON.parse(me);
  Logger.log('Cuenta: '+c0+' id='+yo.id+' '+(yo.nickname||''));
  const pruebas={
    'Pagos recibidos':'/v1/payments/search?sort=date_created&criteria=desc&limit=5',
    'Pagos hechos por vos':'/v1/payments/search?sort=date_created&criteria=desc&limit=5&payer.id='+yo.id,
    'Movimientos de la cuenta':'/mercadopago_account/movements/search?limit=5&sort=date_created&criteria=desc',
    'Saldo':'/users/'+yo.id+'/mercadopago_account/balance'
  };
  Object.keys(pruebas).forEach(n=>{
    const [c,t]=mpGet_(pruebas[n]);let res;
    try{const j=JSON.parse(t);const l=j.results||[];
      res=(j.paging?'total '+j.paging.total+' · ':'')+(l.length?l.slice(0,5).map(x=>[String(x.date_created||'').slice(0,16),x.transaction_amount!=null?x.transaction_amount:x.amount,x.description||x.detail||x.type||'',x.payment_type_id||x.financial_entity||'',x.status||''].join(' / ')).join(' || '):t.slice(0,160));
    }catch(e){res=t.slice(0,160)}
    Logger.log(n+' → HTTP '+c+' · '+res);
  });
}

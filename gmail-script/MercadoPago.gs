// Wolet · Mercado Pago. Cada 5 minutos le pide a Wolet que traiga los pagos, ingresos y saldo nuevos de MP.
// La clave del conector va en Configuración del proyecto > Propiedades del script, como WOLET_API_KEY (la pega Demi).
// El token de Mercado Pago no va acá: vive en Vercel como MP_TOKEN.
function sincronizarMP(){
  const k=PropertiesService.getScriptProperties().getProperty('WOLET_API_KEY');
  if(!k)throw new Error('Falta WOLET_API_KEY en Propiedades del script');
  const r=UrlFetchApp.fetch('https://wolet.vercel.app/api/wolet',{method:'post',contentType:'application/json',
    headers:{Authorization:'Bearer '+k},payload:JSON.stringify({accion:'sincronizar_mp'}),muteHttpExceptions:true});
  Logger.log(r.getResponseCode()+' '+r.getContentText().slice(0,300));
}
// Ejecutar una vez: deja la revisión automática cada 5 minutos y prueba ya.
function instalarMP(){
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='sincronizarMP').forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sincronizarMP').timeBased().everyMinutes(5).create();
  sincronizarMP();
}

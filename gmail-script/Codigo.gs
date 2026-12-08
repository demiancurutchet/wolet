// Wolet · trae los resúmenes de tarjeta que manda el Galicia por mail y los deja
// en el buzón de Wolet (Firestore). Corre cada hora en tu cuenta de Google.
// Solo lee mails de e-resumen@bancogalicia.com.ar y e-resumen@mensajesgalicia.com.ar con un PDF adjunto.

const PROYECTO = 'wolet-286e2';
const BUSQUEDA = 'from:(e-resumen@bancogalicia.com.ar OR e-resumen@mensajesgalicia.com.ar) has:attachment filename:pdf newer_than:45d';

function revisarResumenes() {
  const props = PropertiesService.getUserProperties();
  const vistos = JSON.parse(props.getProperty('vistos') || '[]');
  const hilos = GmailApp.search(BUSQUEDA, 0, 20);
  hilos.forEach(h => h.getMessages().forEach(m => {
    const id = m.getId();
    if (vistos.includes(id)) return;
    m.getAttachments().filter(a => /\.pdf$/i.test(a.getName()) || a.getContentType() === 'application/pdf')
      .forEach((a, i) => subir(id + (i ? '-' + i : ''), m, a));
    vistos.push(id);
  }));
  props.setProperty('vistos', JSON.stringify(vistos.slice(-200)));
}

function subir(docId, m, a) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROYECTO +
    '/databases/(default)/documents/buzon?documentId=' + encodeURIComponent(docId);
  const cuerpo = { fields: {
    asunto: { stringValue: m.getSubject() },
    nombre: { stringValue: a.getName() },
    fecha:  { stringValue: m.getDate().toISOString() },
    pdf:    { stringValue: Utilities.base64Encode(a.getBytes()) }
  }};
  const r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(cuerpo),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROYECTO },
    muteHttpExceptions: true
  });
  const c = r.getResponseCode();
  if (c >= 300 && c !== 409) throw new Error('No pude guardar el resumen (' + c + '): ' + r.getContentText().slice(0, 300));
}

// Correr UNA vez: crea el aviso automático cada hora y revisa ya mismo.
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('revisarResumenes').timeBased().everyHours(1).create();
  revisarResumenes();
}

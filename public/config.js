// Configurazione frontend:
// - Se la Web App gira su hosting statico (es. GitHub Pages), imposta qui l'URL
//   della Web App di Google Apps Script (es. 'https://script.google.com/macros/s/.../exec').
// - Se gira con il backend server (Cloud Run / locale), lascia appsScriptUrl vuoto ''
//   così usa automaticamente le rotte /api/register e /api/verify.
window.APP_CONFIG = {
  appsScriptUrl:
    'https://script.google.com/macros/s/AKfycbzCz9VCNKJvy6RMQe7V-PBIWzvS5v0dW1H4QNL9YvFIh6bKTk1V4mDsDPd34nsEE8q2/exec',
  ticketPriceEur: 20,
  maxParticipants: 10,
  whatsappNumber: '393316505619',
};

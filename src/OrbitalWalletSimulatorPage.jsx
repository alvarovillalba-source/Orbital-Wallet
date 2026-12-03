import { useEffect, useState } from "react";
import walletLogo from "./assets/OrbitalWallet.webp";

const people = ["Prueba", "Prueba", "Prueba"];
const IOS = {
  welcome: "Bienvenida", home: "Inicio", transfer: "Transferir", pay: "Pagar", account: "Cuenta", history: "Historial",
  personal: "Datos personales", profile: "Perfil", alias: "Con alias", bank: "Con datos de una cuenta",
  own: "A tus cuentas", saved: "Giros guardados", help: "Ayuda y soporte", docs: "Documentación", qr: "QR",
  receipt: "Comprobante", password: "Cambiar contraseña", dateFormat: "Formato de fecha", aliasDetail: "Mi alias", recharge: "Recargas",
  signIntro: "Activar Orbital Sign", signPassword: "Confirmá tu contraseña", signCode: "Código de activación", signBiometric: "Confirmá con biometría", signSuccess: "Orbital Sign activado",
};
const ANDROID = { welcome: "Bienvenida", home: "Inicio", send: "Enviar", transfer: "Transferir", pay: "Pagar", account: "Cuenta", history: "Historial", qr: "QR", profile: "Perfil", alias: "Transferir con alias", bank: "Transferir con datos", own: "Tus cuentas", giroWallet: "Giros", savedGiros: "Giros guardados", receipt: "Comprobante", personal: "Datos personales", aliasDetail: "Mi alias", help: "Ayuda y soporte", docs: "Documentación", password: "Cambiar contraseña", dateFormat: "Formato de fecha", signIntro: "Activar Orbital Sign", signPassword: "Confirmá tu contraseña", signCode: "Código de activación", signBiometric: "Confirmá con biometría", signSuccess: "Orbital Sign activado" };

const DEFAULT_FUNCTIONS = {
  ios: [
    { id: "ios-transfer", label: "Enviar", labelEn: "Send", icon: "➤", target: "transfer", enabled: true, references: [] },
    { id: "ios-pay", label: "Pagar", labelEn: "Pay", icon: "▤", target: "pay", enabled: true, references: [] },
    { id: "ios-qr", label: "QR", labelEn: "QR", icon: "▦", target: "qr", enabled: true, references: [] },
    { id: "ios-help", label: "Soporte", labelEn: "Support", icon: "●●●", target: "help", enabled: true, references: [] },
  ],
  android: [
    { id: "android-send", label: "Enviar", labelEn: "Send", icon: "➤", target: "send", enabled: true, references: [] },
    { id: "android-pay", label: "Pagar", labelEn: "Pay", icon: "▤", target: "pay", enabled: true, references: [] },
    { id: "android-qr", label: "QR", labelEn: "QR", icon: "▦", target: "qr", enabled: true, references: [] },
    { id: "android-help", label: "Soporte", labelEn: "Support", icon: "●●●", target: "help", enabled: true, references: [] },
  ],
};
const ACTION_DESTINATIONS = [
  ["transfer", "Transferir"], ["send", "Enviar"], ["pay", "Pagar"], ["qr", "QR"], ["help", "Ayuda y soporte"],
  ["account", "Cuenta"], ["history", "Historial"], ["profile", "Perfil"], ["aliasDetail", "Mi alias"], ["docs", "Documentación"],
];

function readLocalSimulatorConfig() {
  try {
    const local = JSON.parse(localStorage.getItem("orbital-wallet-simulator-config") || "null");
    return Array.isArray(local?.ios) && Array.isArray(local?.android) ? local : null;
  } catch {
    return null;
  }
}

const SCREEN_LABELS_EN = {
  welcome: "Welcome", home: "Home", send: "Send", transfer: "Transfer", pay: "Pay", account: "Account", history: "History", qr: "QR", profile: "Profile",
  personal: "Personal details", alias: "By alias", bank: "With bank details", own: "Your accounts", saved: "Saved transfers", savedGiros: "Saved transfers", giroWallet: "Wallet transfers", help: "Help & support", docs: "Documents", receipt: "Receipt", password: "Change password", dateFormat: "Date format", aliasDetail: "My alias", recharge: "Top up", changeAccount: "Change account", loginPassword: "Sign in", signIntro: "Activate Orbital Sign", signPassword: "Confirm your password", signCode: "Activation code", signBiometric: "Confirm with biometrics", signSuccess: "Orbital Sign activated",
};

const SCREEN_INFO_EN = {
  welcome: ["Biometric sign in & shortcuts", "Personal greeting, Face ID or fingerprint sign-in, and quick access to Send, Pay, QR, and Support. No balance is shown here.", "Sign in with biometrics or password"],
  home: ["Wallet overview", "Shows the protected balance, quick actions, and recent activity.", "Send · Pay · Account · History"],
  send: ["Choose what to send", "Start a bank transfer or send money to another wallet.", "Bank transfer · Wallet transfer"],
  transfer: ["Choose a transfer type", "Send by alias, bank details, between your own accounts, or to a saved contact.", "Alias · Bank account · Your accounts"],
  alias: ["Transfer by alias", "Select an alias type and enter the recipient’s alias.", "Alias type · Alias value"],
  bank: ["Choose a bank", "Search for and select the recipient’s bank to continue.", "Search banks · Select a bank"],
  own: ["Transfer between your accounts", "Choose a linked account. Account numbers are hidden.", "Select destination account"],
  giroWallet: ["Wallet transfer", "Choose a destination wallet to start a transfer.", "Search wallets · Select destination"],
  saved: ["Saved transfers", "An empty state for saved recipients, with a shortcut to start a transfer.", "Send a transfer"],
  savedGiros: ["Saved transfers", "An empty state for frequent transfers, with a shortcut to start a new one.", "Send a transfer"],
  pay: ["Payment options", "Shortcuts for bill payments, bus cards, and mobile top-ups.", "Services · Bus cards · Top-ups"],
  recharge: ["Saved top-ups", "View saved top-ups or start a new mobile top-up.", "Top up balance"],
  account: ["Protected account details", "Alias, account holder, bank, and receiving details. Personal identifiers are masked.", "Copy · Share · Export"],
  profile: ["Profile & preferences", "Personal details, alias, security, preferences, documents, and support.", "Personal details · Alias · Security · Support"],
  personal: ["Protected personal details", "ID, birth date, contact information, and address are hidden or replaced with Prueba.", "Private information is masked"],
  aliasDetail: ["Alias status", "Confirms the alias is active and shows protected account details.", "View or delete alias"],
  history: ["Transaction history", "Review recent activity and open a transaction receipt.", "Select a transaction"],
  receipt: ["Transfer receipt", "Shows date, reference, amount, sender, recipient, and status with names anonymized.", "Transfer · Share · Download"],
  qr: ["QR payments", "QR reader view with a shortcut to payment options.", "Scan QR · View payments"],
  help: ["Help & support", "Support requests and help topics for payments, transfers, QR, balance, and activity.", "My requests · Help topics"],
  docs: ["Documents", "Terms and conditions, privacy policy, and banking agreement.", "Open a document"],
  password: ["Change password", "Identity check with the ID number masked.", "Continue"],
  dateFormat: ["Date format", "Choose how dates appear in the app.", "DD/MM/YY · MM/DD/YY"],
  loginPassword: ["Sign in with password", "Enter your password to access your Orbital Wallet account.", "Password · Sign in"],
  changeAccount: ["Switch account", "Sign in with another account.", "Enter password"],
  signIntro: ["Activate Orbital Sign", "Link this phone to authorize transfers and payments with Face ID, Touch ID, or your device biometrics.", "App updated · Email access · Biometrics configured"],
  signPassword: ["Confirm your password", "For security, confirm the password you use to access Orbital Wallet.", "Enter password · Continue"],
  signCode: ["Enter the activation code", "A six-digit code was sent to the email registered to your account.", "Enter code · Verify"],
  signBiometric: ["Confirm with biometrics", "Approve this phone using Face ID, Touch ID, or your Android biometric prompt.", "Continue with biometrics"],
  signSuccess: ["Orbital Sign activated", "This phone is now linked to your account for authorizing transfers and payments.", "Orbital Sign · Active"],
};

const EN_TEXT = {
  "Hola, Prueba!": "Hi, Prueba!", "¡Hola, Prueba!": "Hi, Prueba!", "Ingresá con tu huella o rostro, o elegí un": "Sign in with Face ID or choose a", "acceso directo": "shortcut", "Ingresar con biometría": "Sign in with biometrics", "Usar contraseña": "Use password", "Entrar": "Sign in", "Pagar": "Pay", "Enviar": "Send", "Soporte": "Support", "Cambiar de cuenta": "Switch account", "¿No sos Prueba?": "Not Prueba?", "Acceso biométrico": "Biometric access", "Perfil": "Profile", "Inicio": "Home", "Cuenta": "Account", "Historial": "History", "Saldo disponible": "Available balance", "Últimos movimientos": "Recent activity", "Transferencia recibida": "Incoming transfer", "Transferencia enviada": "Outgoing transfer", "Pago con QR": "QR payment", "Bienvenida": "Welcome", "Documentación": "Documents", "Ayuda y soporte": "Help & support", "Datos personales": "Personal details", "Datos de mi cuenta": "Account details", "Alias": "Alias", "Titular": "Account holder", "Entidad": "Bank", "Cédula": "ID number", "Número de cuenta": "Account number", "Moneda": "Currency", "Guaraníes": "Guaranies", "Copiar": "Copy", "Compartir": "Share", "Exportar": "Export", "Seguridad": "Security", "Cambiar contraseña": "Change password", "Preferencias": "Preferences", "Notificaciones": "Notifications", "Reducir animaciones": "Reduce animations", "Idioma": "Language", "Español": "English", "Formato de fecha": "Date format",  "Solicitar cierre de cuenta": "Request account closure", "Cerrar sesión": "Sign out", "Tus datos personales": "Your personal details", "La información que tenemos registrada.": "The information registered on your account.", "Documento": "ID number", "Nombre completo": "Full name", "Fecha de nacimiento": "Date of birth", "Sexo": "Gender", "Nacionalidad": "Nationality", "Estado civil": "Marital status", "Ciudad / Departamento": "City / Department", "Correo electrónico": "Email address", "Teléfono": "Phone number", "Copiá, compartí o exportá estos datos para recibir una transferencia bancaria.": "Copy, share, or export these details to receive a bank transfer.", "Tipo": "Type", "Estado": "Status", "ACTIVO": "ACTIVE", "Alias activo": "Active alias", "Eliminar alias": "Delete alias", "Elegí cómo querés continuar.": "Choose how you want to continue.", "Continuar": "Continue", "Ingresá tu contraseña": "Enter your password", "Accedé a tu cuenta de Orbital Wallet.": "Sign in to your Orbital Wallet account.", "Contraseña": "Password",  "Ingresar": "Sign in", "Transferir": "Transfer", "Giros": "Transfers", "Cómo querés transferir?": "How would you like to transfer?", "Cómo querés enviar dinero?": "How would you like to send money?", "Elegí cómo enviar dinero o buscá un contacto guardado.": "Choose how to send money or search for a saved contact.", "Nueva transferencia": "New transfer", "Con alias": "By alias", "Con datos de una cuenta": "With bank details", "A tus cuentas": "Between your accounts", "A tus contactos": "Your contacts", "Buscar por nombre o institución": "Search by name or institution", "A quién transferís?": "Who are you sending money to?", "Seleccioná el tipo de alias y escribí el dato del destinatario.": "Select an alias type and enter the recipient's details.", "Tipo de alias": "Alias type", "Seleccioná el tipo": "Select a type", "Valor del alias": "Alias value", "Elegí primero el tipo de alias": "Select an alias type first", "Siguiente": "Next", "A dónde transferís?": "Where are you sending money?", "Buscá y seleccioná la entidad bancaria.": "Search for and select a bank.", "Buscar entidad": "Search banks", "Transferí entre tus cuentas": "Transfer between your accounts", "Elegí la cuenta a la que querés transferir.": "Choose the account you want to transfer to.", "Buscar": "Search", "Estamos para ayudarte": "We’re here to help", "Elegí una opción para encontrar la ayuda que necesitás.": "Choose an option to find the help you need.", "Tu seguridad primero": "Your security comes first", "Nunca compartas tu contraseña ni códigos de seguridad.": "Never share your password or security codes.", "Actividad": "Activity", "Mis casos": "My requests", "Consultá el estado de tus solicitudes": "Check the status of your requests", "¿Cómo podemos ayudarte?": "How can we help?", "Pagos de servicios": "Bill payments", "Facturas, cuotas, impuestos y más": "Bills, installments, taxes, and more", "Transferencias": "Transfers", "Envíos pendientes, rechazados o con error": "Pending, rejected, or failed transfers", "Pagos con QR": "QR payments", "Consultas sobre tus pagos": "Questions about your payments", "Saldo y movimientos": "Balance and activity", "Movimientos y saldo de tu cuenta": "Account balance and activity", "Elegí el tipo de envío que querés realizar.": "Choose the type of transfer you want to make.", "Transferencia": "Bank transfer", "Giro": "Wallet transfer", "A qué billetera querés girar?": "Which wallet would you like to send to?", "Buscar billetera": "Search wallets", "Enviar un giro": "Send transfer", "Giros guardados": "Saved transfers", "Tus destinatarios guardados aparecerán aquí.": "Your saved recipients will appear here.", "Todavía no hay giros guardados.": "There are no saved transfers yet.", "Comprobante": "Receipt", "Comprobante de transferencia": "Transfer receipt", "Fecha": "Date", "Referencia": "Reference", "Origen": "From", "Destino": "To", "Completada": "Completed", "Descargar": "Download", "Escaneá un código QR": "Scan a QR code", "Pagá de forma fácil y segura con Orbital Wallet.": "Pay easily and securely with Orbital Wallet.", "Ver pagos": "View payments", "Qué querés pagar?": "What would you like to pay?", "Servicios": "Services",  "Tarjetas de bus": "Bus cards", "Recarga de saldo": "Mobile top-up", "Recargas": "Top-ups", "Recargas guardadas": "Saved top-ups", "Todavía no tenés recargas guardadas.": "You have no saved top-ups yet.", "Recargar saldo": "Top up balance", "Términos y condiciones": "Terms and conditions", "Política de privacidad": "Privacy policy", "Contrato bancario": "Banking agreement",  "Tu alias bancario se encuentra activo y listo para recibir transferencias.": "Your bank alias is active and ready to receive transfers.", "Cédula de identidad": "ID number", "Ingresá tu cédula": "Enter your ID number", "Usá la cédula registrada para continuar.": "Enter the ID number registered to continue.", "Seleccioná un formato de fecha": "Select a date format", "Prueba": "Prueba",   "v1.3.0-25": "v1.3.0-25", "ES": "EN"
};

Object.assign(EN_TEXT, {
  "Español": "English", "Elegí cómo querés continuar.": "Choose how you want to continue.", "Giros guardados": "Saved transfers", "A tus cuentas": "Between your accounts", "A tus contactos": "Your contacts", "Nueva transferencia": "New transfer", "Buscar por nombre o institución": "Search by name or institution", "Tipo de alias": "Alias type", "Valor del alias": "Alias value", "Elegí primero el tipo de alias": "Select an alias type first", "Buscar entidad": "Search banks", "Transferí entre tus cuentas": "Transfer between your accounts", "Elegí la cuenta a la que querés transferir.": "Choose the account you want to transfer to.", "Saldo disponible": "Available balance", "Saldo disponible　◉": "Available balance　◉", "Cerrar sesión": "Sign out", "Solicitar cierre de cuenta": "Request account closure", "Reducir animaciones": "Reduce animations", "Formato de fecha": "Date format", "Seleccioná un formato de fecha": "Select a date format", "Transferencia recibida": "Incoming transfer", "Transferencia enviada": "Outgoing transfer", "Pago con QR": "QR payment", "Cómo querés transferir?": "How would you like to transfer?", "Cómo querés enviar dinero?": "How would you like to send money?", "Elegí cómo enviar dinero o buscá un contacto guardado.": "Choose how to send money or search for a saved contact.", "Qué querés pagar?": "What would you like to pay?", "Tarjetas de bus": "Bus cards", "Recargas guardadas": "Saved top-ups", "Todavía no hay giros guardados.": "There are no saved transfers yet.", "Todavía no tenés recargas guardadas.": "You have no saved top-ups yet.", "Ingresá tu cédula": "Enter your ID number", "Usá la cédula registrada para continuar.": "Enter the ID number registered to continue.", "Acceso biométrico y atajos": "Biometric sign-in & shortcuts", "Tu seguridad primero": "Your security comes first", "Mi alias": "My alias", "Estado civil": "Marital status", "Ciudad / Departamento": "City / Department", "Correo electrónico": "Email address", "Prueba": "Prueba"
});

Object.assign(EN_TEXT, {
  "Mostrar saldo": "Show balance", "Ocultar saldo": "Hide balance", "Nro. de cuenta •••• 4821": "Account no. •••• 4821", "Tus destinatarios guardados aparecerán aquí.": "Your saved recipients will appear here.", "El alias bancario se encuentra activo y listo para recibir transferencias.": "The bank alias is active and ready to receive transfers.", "Saldo disponible　◉": "Available balance　◉", "Datos personales protegidos": "Personal details protected", "Seleccioná el tipo de alias e ingresá el valor para identificar al destinatario.": "Select an alias type and enter the value to identify the recipient.", "Elegí una cuenta vinculada para transferir entre tus cuentas.": "Choose a linked account to transfer between your accounts.", "Todavía no hay giros guardados.": "There are no saved transfers yet.", "Buscá la entidad bancaria de destino.": "Search for the recipient bank.", "No hay datos disponibles.": "No data available."
});

Object.assign(EN_TEXT, {
  "Tu alias bancario está activo y listo para recibir transferencias.": "Your bank alias is active and ready to receive transfers.", "Si querés cambiar tu alias, primero debés eliminarlo y luego registrar uno nuevo.": "To change your alias, delete it first and then register a new one.", "Valor": "Value", "Prueba": "Prueba"
});

function applyPhoneTranslation(language) {
  const screenRoot = document.querySelector(".sim-app-screen");
  if (!screenRoot) return;
  const walker = document.createTreeWalker(screenRoot, NodeFilter.SHOW_TEXT);
  let textNode;
  while ((textNode = walker.nextNode())) {
    const wasTranslated = Boolean(textNode.__originalText && textNode.nodeValue === textNode.__translatedText);
    const source = wasTranslated ? textNode.__originalText : textNode.nodeValue;
    if (language === "en") {
      const leading = source.match(/^\s*/)?.[0] || "";
      const trailing = source.match(/\s*$/)?.[0] || "";
      const translation = EN_TEXT[source.trim()];
      if (translation) { textNode.__originalText = source; textNode.__translatedText = `${leading}${translation}${trailing}`; textNode.nodeValue = textNode.__translatedText; }
      else if (!wasTranslated) { delete textNode.__originalText; delete textNode.__translatedText; }
    } else {
      if (wasTranslated) textNode.nodeValue = textNode.__originalText;
      delete textNode.__originalText;
      delete textNode.__translatedText;
    }
  }
  screenRoot.querySelectorAll("input,button,[aria-label],[title]").forEach((element) => {
    ["placeholder", "aria-label", "title"].forEach((attribute) => {
      const originalKey = `original_${attribute.replaceAll("-", "_")}`;
      const translatedKey = `translated_${attribute.replaceAll("-", "_")}`;
      const current = element.getAttribute(attribute);
      const wasTranslated = Boolean(element.dataset[originalKey] && current === element.dataset[translatedKey]);
      const source = wasTranslated ? element.dataset[originalKey] : current;
      if (language === "en" && source && EN_TEXT[source]) { element.dataset[originalKey] = source; element.dataset[translatedKey] = EN_TEXT[source]; element.setAttribute(attribute, EN_TEXT[source]); }
      else if (language === "es") {
        if (wasTranslated) element.setAttribute(attribute, source);
        delete element.dataset[originalKey];
        delete element.dataset[translatedKey];
      } else if (!wasTranslated) { delete element.dataset[originalKey]; delete element.dataset[translatedKey]; }
    });
  });
}



const SCREEN_INFO = {
  ios: {
    welcome: ["Acceso biométrico y atajos", "Saludo personal, opciones de huella o rostro y accesos directos a Enviar, Pagar, QR y Soporte. El saldo no se muestra aquí.", "Entrar con biometría o contraseña"],
    home: ["Resumen de la billetera", "Muestra el saldo protegido, accesos rápidos y los últimos movimientos.", "Enviar · Pagar · Cuenta · Historial"],
    transfer: ["Elegí el tipo de transferencia", "Permite enviar con alias, con datos bancarios, entre cuentas propias o desde un contacto guardado.", "Alias · Cuenta bancaria · Tus cuentas"],
    alias: ["Transferencia con alias", "Seleccioná el tipo de alias e ingresá el dato del destinatario.", "Tipo de alias · Valor del alias"],
    bank: ["Selección de entidad bancaria", "Buscá el banco de destino y elegilo para continuar con los datos de la cuenta.", "Buscar banco · Seleccionar entidad"],
    own: ["Transferencia entre cuentas propias", "Elegí una cuenta bancaria vinculada. Los números de cuenta aparecen ocultos.", "Seleccionar cuenta de destino"],
    pay: ["Accesos para pagar", "Agrupa pagos de servicios, tarjetas de bus y recargas de saldo.", "Servicios · Tarjetas de bus · Recargas"],
    profile: ["Perfil y preferencias", "Consultá datos personales, alias, seguridad, preferencias y soporte.", "Datos personales · Alias · Seguridad · Ayuda"],
    personal: ["Datos personales protegidos", "Documento, nacimiento, contacto y domicilio están ocultos o reemplazados por Prueba.", "Información privada enmascarada"],
    account: ["Datos de cuenta protegidos", "Incluye alias, titular, entidad y datos para recibir transferencias. Los identificadores quedan protegidos.", "Copiar · Compartir · Exportar"],
    history: ["Historial de operaciones", "Lista movimientos recientes y permite abrir el comprobante de una operación.", "Seleccionar movimiento"],
    receipt: ["Comprobante de transferencia", "Presenta fecha, referencia, importe, origen, destino y estado con nombres anonimizados.", "Transferir · Compartir · Descargar"],
    qr: ["Acceso a pagos con QR", "Vista del lector QR y acceso a las opciones de pago.", "Escanear QR · Ver pagos"],
    help: ["Ayuda y soporte", "Acceso a casos y temas de ayuda para pagos, transferencias, QR, saldo y movimientos.", "Mis casos · Temas de ayuda"],
    saved: ["Giros guardados", "Estado vacío de destinatarios guardados y acceso para iniciar un giro.", "Enviar un giro"],
    recharge: ["Recargas guardadas", "Muestra recargas guardadas y permite iniciar una recarga de saldo.", "Recargar saldo"],
    docs: ["Documentación", "Términos y condiciones, política de privacidad y contrato bancario.", "Abrir documento"],
    password: ["Cambio de contraseña", "Validación de identidad con el documento enmascarado.", "Continuar"],
    dateFormat: ["Formato de fecha", "Preferencia para elegir cómo se presentan las fechas en la aplicación.", "DD/MM/AA · MM/DD/AA"],
    aliasDetail: ["Estado del alias", "Confirma que el alias está activo y presenta los datos protegidos.", "Consultar o eliminar alias"],
    signIntro: ["Activá Orbital Sign", "Vinculá este teléfono para autorizar transferencias y pagos con Face ID, Touch ID o la biometría del dispositivo.", "App actualizada · Acceso al correo · Biometría configurada"],
    signPassword: ["Confirmá tu contraseña", "Por seguridad, confirmá la contraseña con la que entrás a la app.", "Ingresar contraseña · Continuar"],
    signCode: ["Escribí el código de activación", "Enviamos un código de 6 dígitos al correo registrado en tu cuenta.", "Ingresar código · Verificar"],
    signBiometric: ["Confirmá con biometría", "Autorizá este teléfono con Face ID, Touch ID o la biometría de tu dispositivo.", "Continuar con biometría"],
    signSuccess: ["¡Orbital Sign activado!", "Este teléfono ya está vinculado para autorizar tus transferencias y pagos.", "Orbital Sign · ACTIVO"],
  },
  android: {
    welcome: ["Acceso previo al inicio", "Pantalla de acceso con atajos a Enviar, Pagar, QR y Soporte. El saldo aparece recién después de entrar.", "Entrar · Cambiar de cuenta · Continuar"],
    home: ["Inicio después del ingreso", "Muestra el saldo disponible, accesos a Enviar, Pagar, Cuenta e Historial y los últimos movimientos.", "Enviar · Pagar · Cuenta · Historial"],
    send: ["Elegí qué querés enviar", "Separá una transferencia bancaria de un giro a otra billetera.", "Transferencia · Giro"],
    transfer: ["Elegí el tipo de transferencia", "Podés enviar con alias, con datos bancarios, a tus propias cuentas o elegir un contacto.", "Alias · Cuenta bancaria · Tus cuentas"],
    alias: ["Transferencia con alias", "Seleccioná el tipo de alias e ingresá el valor para identificar al destinatario.", "Tipo de alias · Valor del alias"],
    bank: ["Selección de banco", "Buscá la entidad bancaria de destino y selecciónala para continuar.", "Buscar banco · Seleccionar entidad"],
    own: ["Cuentas propias", "Seleccioná una cuenta vinculada para transferir. Los números aparecen ocultos.", "Seleccionar cuenta"],
    giroWallet: ["Giro a otra billetera", "Elegí la billetera de destino para iniciar un giro.", "Buscar billetera · Seleccionar destino"],
    savedGiros: ["Giros guardados", "Estado vacío de giros frecuentes con acceso para iniciar un nuevo envío.", "Enviar un giro"],
    receipt: ["Comprobante de operación", "Detalle de fecha, referencia, monto, origen, destino y estado. Los nombres están anonimizados.", "Transferir · Compartir · Descargar"],
    profile: ["Perfil y configuración", "Datos personales, alias, seguridad, preferencias, documentación y ayuda.", "Datos personales · Alias · Seguridad · Cuenta"],
    personal: ["Datos personales protegidos", "Documento, nacimiento, contacto y domicilio están ocultos o reemplazados por Prueba.", "Información privada enmascarada"],
    account: ["Datos de cuenta protegidos", "Datos bancarios para recibir una transferencia, con identificadores ocultos.", "Copiar · Compartir · Exportar"],
    qr: ["Pagos con QR", "Vista del lector QR y acceso a las opciones de pago.", "Escanear QR · Ver pagos"],
    pay: ["Opciones de pago", "Servicios, tarjetas de bus y recargas de saldo.", "Servicios · Tarjetas de bus · Recargas"],
    help: ["Ayuda y soporte", "Acceso a casos y categorías de ayuda para pagos, transferencias, QR y saldo.", "Mis casos · Temas de ayuda"],
    docs: ["Documentación", "Términos y condiciones, política de privacidad y contrato bancario.", "Abrir documento"],
    password: ["Cambio de contraseña", "Validación de identidad con la cédula protegida.", "Continuar"],
    dateFormat: ["Formato de fecha", "Preferencia para el formato de fechas dentro de la aplicación.", "DD/MM/AA · MM/DD/AA"],
    aliasDetail: ["Estado del alias", "Confirma el estado activo y presenta datos protegidos.", "Consultar o eliminar alias"],
    signIntro: ["Activá Orbital Sign", "Vinculá este teléfono para autorizar transferencias y pagos con la biometría de tu dispositivo.", "App actualizada · Acceso al correo · Biometría configurada"],
    signPassword: ["Confirmá tu contraseña", "Por seguridad, confirmá la contraseña con la que entrás a la app.", "Ingresar contraseña · Continuar"],
    signCode: ["Escribí el código de activación", "Enviamos un código de 6 dígitos al correo registrado en tu cuenta.", "Ingresar código · Verificar"],
    signBiometric: ["Confirmá con biometría", "Autorizá este teléfono con la biometría configurada en Android.", "Continuar con biometría"],
    signSuccess: ["¡Orbital Sign activado!", "Este teléfono ya está vinculado para autorizar tus transferencias y pagos.", "Orbital Sign · ACTIVO"],
  },
};

function Icon({ children }) { return <span className="sim-icon" aria-hidden="true">{children}</span>; }

function SimNav({ screen, go }) {
  const tabs = [["home", "⌂", "Inicio"], ["qr", "⌘", "QR"], ["profile", "♙", "Perfil"]];
  return <nav className="sim-bottom-nav">{tabs.map(([key, icon, label]) => <button key={key} className={(screen === key || (key === "history" && screen === "receipt")) ? "active" : ""} onClick={() => go(key)} type="button"><span>{icon}</span>{label}</button>)}</nav>;
}

function ProfileScreen({ os, go, onLogout, signActivated }) {
  const ios = os === "ios";
  return <div className="sim-profile-screen">
    <h2>Hola, Prueba!</h2><small>Perfil</small>
    <div className="sim-list-card">
      <button onClick={() => go("personal")}><Icon>♙</Icon><span>Datos personales</span><b>›</b></button>
      <button onClick={() => go("aliasDetail")}><Icon>@</Icon><span>Alias <em className="sim-active-pill">ACTIVO</em></span><b>›</b></button>
    </div>
    <small className="sim-group-label">Seguridad</small><div className="sim-list-card">
      <button onClick={() => go("password")}><Icon>♧</Icon><span>Cambiar contraseña</span><b>›</b></button>
      <button><Icon>◉</Icon><span>Acceso biométrico</span><em className="sim-toggle on" /></button>
      <button onClick={() => go("signIntro")}><Icon>♢</Icon><span>Orbital Sign<small>Autorizá transferencias y pagos</small></span><em className={`sim-sign-pill${signActivated ? " is-active" : ""}`}>{signActivated ? "ACTIVO" : "INACTIVO"}</em><b>›</b></button>
    </div>
    <small className="sim-group-label">Preferencias</small><div className="sim-list-card">
      <button><Icon>♧</Icon><span>Notificaciones<small>Pagos, movimientos, seguridad, promociones y mucho más.</small></span><em className="sim-toggle on" /></button>
      {!ios && <button><Icon>▣</Icon><span>Reducir animaciones</span><em className="sim-toggle" /></button>}
      <button><Icon>文</Icon><span>Idioma</span><small className="sim-right-value">Español</small></button>
      <button onClick={() => go("dateFormat")}><Icon>▦</Icon><span>Formato de fecha</span><small className="sim-right-value">DD/MM/AA</small></button>
    </div>
    <small className="sim-group-label">Cuenta</small><div className="sim-list-card">
      <button onClick={() => go("help")}><Icon>?</Icon><span>Ayuda y soporte</span><b>›</b></button>
      <button><Icon>▣</Icon><span>Solicitar cierre de cuenta</span><b>›</b></button>
      <button onClick={() => go("docs")}><Icon>▤</Icon><span>Documentación</span><b>›</b></button>
      <button type="button" onClick={onLogout}><Icon>↪</Icon><span>Cerrar sesión</span></button>
    </div>
  </div>;
}

function PersonalScreen({ go }) {
  const rows = [["Documento", "•••••••"], ["Nombre completo", "Prueba"], ["Fecha de nacimiento", "••/••/••••"], ["Sexo", "Prueba"], ["Nacionalidad", "Prueba"], ["Estado civil", "Prueba"], ["Ciudad / Departamento", "Prueba"], ["Correo electrónico", "Prueba"], ["Teléfono", "Prueba"]];
  return <Subpage title="Datos personales" go={go}><h2>Tus datos personales</h2><p>La información que tenemos registrada.</p><div className="sim-data-card">{rows.map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div></Subpage>;
}

function AccountDetails({ go }) { return <Subpage title="Datos de mi cuenta" go={go}><h2>Datos de mi cuenta</h2><p>Copiá, compartí o exportá estos datos para recibir una transferencia bancaria.</p><div className="sim-account-card"><b>◉ ORBITAL WALLET</b><div><small>Alias</small><strong>prueba.orbital</strong></div><div><small>Titular</small><strong>Prueba</strong></div><div><small>Entidad</small><strong>Prueba</strong></div><div><small>Cédula</small><strong>•••••••</strong></div><div><small>Número de cuenta</small><strong>••••••••</strong></div><div><small>Moneda</small><strong>Guaraníes</strong></div></div><div className="sim-account-actions"><button>Copiar</button><button>Compartir</button><button>Exportar</button></div></Subpage>; }

function AndroidWelcome({ go, language, onLanguageChange, functions, onFunctionAction, loggedIn, setLoggedIn }) { return <div className="sim-android-welcome"><div className="sim-ios-welcome-brand"><img src={walletLogo} alt="Orbital Wallet" /></div><div className="sim-ios-welcome-panel"><div className="sim-ios-welcome-copy"><h2>¡Hola, Prueba!</h2><p>Ingresá con tu huella o rostro, o elegí un<br /> acceso directo</p></div><div className="sim-ios-shortcuts">{functions.filter((item) => item.enabled).map((item) => <button key={item.id} disabled={!loggedIn} onClick={() => onFunctionAction(item)}><span>{item.icon}</span>{language === "en" ? item.labelEn || item.label : item.label}</button>)}</div><div className="sim-ios-change-account"><span>¿No sos Prueba?</span><button onClick={() => go("changeAccount")}>Cambiar de cuenta</button></div><button className="sim-ios-language" onClick={() => onLanguageChange(language === "es" ? "en" : "es")}><span>文A</span> {language === "es" ? "ES" : "EN"}</button><small className="sim-ios-version">v1.3.0-25</small><div className="sim-ios-auth"><button className="sim-ios-biometric" onClick={() => { setLoggedIn(true); go("home"); }}>{language === "en" ? "Sign in with biometrics" : "Ingresar con biometría"}</button><button className="sim-ios-password-login" onClick={() => go("loginPassword")}>{language === "en" ? "Use password" : "Usar contraseña"}</button></div></div></div>; }

function IOSWelcome({ go, language, onLanguageChange, functions, onFunctionAction, loggedIn, setLoggedIn }) { return <div className="sim-ios-welcome"><div className="sim-ios-welcome-brand"><img src={walletLogo} alt="Orbital Wallet" /></div><div className="sim-ios-welcome-panel"><div className="sim-ios-welcome-copy"><h2>¡Hola, Prueba!</h2><p>Ingresá con tu huella o rostro, o elegí un<br /> acceso directo</p></div><div className="sim-ios-shortcuts">{functions.filter((item) => item.enabled).map((item) => <button key={item.id} disabled={!loggedIn} onClick={() => onFunctionAction(item)}><span>{item.icon}</span>{language === "en" ? item.labelEn || item.label : item.label}</button>)}</div><div className="sim-ios-change-account"><span>¿No sos Prueba?</span><button onClick={() => go("changeAccount")}>Cambiar de cuenta</button></div><button className="sim-ios-language" onClick={() => onLanguageChange(language === "es" ? "en" : "es")}><span>文A</span> {language === "es" ? "ES" : "EN"}</button><small className="sim-ios-version">v1.3.0-25</small><div className="sim-ios-auth"><button className="sim-ios-biometric" onClick={() => { setLoggedIn(true); go("home"); }}>{language === "en" ? "Sign in with biometrics" : "Ingresar con biometría"}</button><button className="sim-ios-password-login" onClick={() => go("loginPassword")}>{language === "en" ? "Use password" : "Usar contraseña"}</button></div></div></div>; }

function IOSPasswordLogin({ go, language, onLanguageChange, onLogin }) { return <div className="sim-password-login-screen"><div className="sim-ios-welcome-brand"><img src={walletLogo} alt="Orbital Wallet" /></div><div className="sim-password-login-panel"><header><h2>{language === "en" ? "Hi, Prueba!" : "¡Hola, Prueba!"}</h2><p>{language === "en" ? "Enter your password to continue" : "Ingresá tu contraseña para continuar"}</p></header><label className="sim-password-field">{language === "en" ? "Password" : "Contraseña"}<span><input type="password" placeholder={language === "en" ? "Enter your password" : "Ingresá tu contraseña"} /><button type="button" aria-label={language === "en" ? "Show password" : "Mostrar contraseña"}>◉</button></span></label><button className="sim-forgot-password" type="button">{language === "en" ? "Forgot your password?" : "¿Olvidaste tu contraseña?"}</button><div className="sim-password-account"><span>{language === "en" ? "Not Prueba?" : "¿No sos Prueba?"}</span><button type="button" onClick={() => go("changeAccount")}>{language === "en" ? "Switch account" : "Cambiar de cuenta"}</button></div><button className="sim-ios-language" onClick={() => onLanguageChange(language === "es" ? "en" : "es")}><span>文A</span> {language === "es" ? "ES" : "EN"}</button><small className="sim-ios-version">v1.4.0-26</small><div className="sim-password-submit"><button onClick={() => { onLogin(); go("home"); }}>{language === "en" ? "Sign in" : "Ingresar"}</button></div></div></div>; }

function Subpage({ title, go, children, close = true }) { return <><div className="sim-subnav"><button onClick={() => go("__back")} type="button">‹</button><span>{title}</span>{close && <button onClick={() => go("__back")} type="button">×</button>}</div><div className="sim-subpage-content">{children}</div></>; }

function TransfersIOS({ go }) {
  return <Subpage title="Transferir" go={go}><h2>Cómo querés transferir?</h2><p>Elegí cómo enviar dinero o buscá un contacto guardado.</p><small className="sim-section-label">Nueva transferencia</small><div className="sim-list-card"><button onClick={() => go("alias")}><Icon>@</Icon><span>Con alias</span><b>›</b></button><button onClick={() => go("bank")}><Icon>▦</Icon><span>Con datos de una cuenta</span><b>›</b></button><button onClick={() => go("own")}><Icon>▱</Icon><span>A tus cuentas</span><b>›</b></button></div><small className="sim-section-label">A tus contactos</small><div className="sim-search">⌕ <span>Buscar por nombre o institución</span></div><div className="sim-contacts">{people.map((person, i) => <button key={i} onClick={() => go("transferAmount")}><i>{person.slice(0, 2).toUpperCase()}</i><span>{person}</span><b>⋮ ›</b></button>)}</div><BalanceFooter /></Subpage>;
}

function AliasForm({ go }) {
  const [aliasType, setAliasType] = useState("");
  return <Subpage title="Transferir con alias" go={go}><h2>A quién transferís?</h2><p>Seleccioná el tipo de alias y escribí el dato del destinatario.</p><label className="sim-field">Tipo de alias<select value={aliasType} onChange={(event) => setAliasType(event.target.value)}><option value="" disabled>Seleccioná el tipo</option><option>Cédula de identidad</option><option>Correo electrónico</option><option>Número de celular</option><option>RUC</option></select></label><label className="sim-field">Valor del alias<input placeholder={aliasType || "Elegí primero el tipo de alias"} disabled={!aliasType} /></label><BalanceFooter /><button className="sim-primary" onClick={() => go("bank")} type="button">Siguiente</button></Subpage>;
}

function BankForm({ go }) { return <Subpage title="Transferir con datos" go={go}><h2>A dónde transferís?</h2><p>Buscá y seleccioná la entidad bancaria.</p><div className="sim-search">⌕ <span>Buscar entidad</span></div><div className="sim-bank-list">{["AGENCIA FINANCIERA DE DESARROLLO", "BANCO ATLAS S.A.", "BANCO BASA S.A.", "BANCO CONTINENTAL S.A.E.C.A.", "BANCO DE LA NACIÓN ARGENTINA", "BANCO FAMILIAR S.A.E.C.A.", "BANCO GNB PARAGUAY", "BANCO ITAÚ PARAGUAY S.A."].map((bank) => <button key={bank} onClick={() => go("own")}>{bank}</button>)}</div><BalanceFooter /><button className="sim-primary" onClick={() => go("own")} type="button">Siguiente</button></Subpage>; }

function OwnAccounts({ go, os }) { return <Subpage title="Tus cuentas" go={go}><h2>Transferí entre tus cuentas</h2><p>Elegí la cuenta a la que querés transferir.</p><div className="sim-list-card">{["BANCO GNB PARAGUAY", "UENO BANK"].map((bank) => <button key={bank} onClick={() => go("transferAmount")}><Icon>▣</Icon><span>{bank}<small>Nro. de cuenta •••• 4821</small></span><b>›</b></button>)}</div><BalanceFooter /></Subpage>; }

function TransferAmount({ go }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState(false);
  const appendDigit = (digit) => setAmount((value) => `${value}${digit}`.replace(/^0+(?=\d)/, ""));
  const eraseDigit = () => setAmount((value) => value.slice(0, -1));
  return <div className="sim-transfer-amount"><header className="sim-transfer-amount-nav"><button type="button" aria-label="Volver" onClick={() => go("__back")}>‹</button><span>Transferir a contacto</span><button type="button" aria-label="Cerrar" onClick={() => go("home")}>×</button></header><h2>¿Cuánto querés transferir?</h2><div className="sim-amount-entry"><span>Gs.</span><input aria-label="Monto a transferir" inputMode="numeric" value={amount || "0"} onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))} /></div><button className="sim-add-note" type="button" onClick={() => setNote((shown) => !shown)}>▤ &nbsp; {note ? "Nota agregada" : "Agregar nota"}</button>{note && <input className="sim-note-input" placeholder="Escribí una nota" autoFocus />}<div className="sim-amount-balance"><span>Saldo disponible</span><strong>Gs. 0&nbsp; ◉</strong></div><div className="sim-amount-continue"><button type="button" disabled={!Number(amount)}>Siguiente</button></div><div className="sim-numeric-keyboard"><div className="sim-keyboard-tools"><span>▦</span><span>▤</span><span>文</span><span>⚙</span><span>♧</span></div><div className="sim-keypad">{["1", "2", "3", "−", "4", "5", "6", "↵", "7", "8", "9", "⌫", ",", "0", ".", "✓"].map((key, index) => <button type="button" key={`${key}-${index}`} className={index === 15 ? "sim-key-done" : ""} onClick={() => index === 11 ? eraseDigit() : /^\d$/.test(key) && appendDigit(key)}>{key}</button>)}</div></div></div>;
}

function HelpScreen({ go }) { return <Subpage title="Ayuda y soporte" go={go} close={false}><h2>Estamos para ayudarte</h2><p>Elegí una opción para encontrar la ayuda que necesitás.</p><div className="sim-warning">⚠️ &nbsp; Tu seguridad primero<br /><small>Nunca compartas tu contraseña ni códigos de seguridad.</small></div><small className="sim-section-label">Actividad</small><div className="sim-list-card"><button><Icon>▣</Icon><span>Mis casos<small>Consultá el estado de tus solicitudes</small></span><b>›</b></button></div><small className="sim-section-label">¿Cómo podemos ayudarte?</small><div className="sim-list-card">{[["Pagos de servicios", "Facturas, cuotas y más"], ["Transferencias", "Envíos pendientes, rechazados o con error"], ["Pagos con QR", "Consultas sobre tus pagos"], ["Saldo y movimientos", "Movimientos y saldo de tu cuenta"]].map(([title, desc]) => <button key={title}><Icon>▣</Icon><span>{title}<small>{desc}</small></span><b>›</b></button>)}</div></Subpage>; }

function WalletHome({ os, go }) {
  const [showBalance, setShowBalance] = useState(false);
  const isIOS = os === "ios";
  const items = isIOS ? [["transfer", "➤", "Enviar"], ["pay", "▧", "Pagar"], ["account", "▤", "Cuenta"], ["history", "◴", "Historial"]] : [["transfer", "➤", "Enviar"], ["pay", "▧", "Pagar"], ["account", "▤", "Cuenta"], ["history", "◴", "Historial"]];
  return <><div className="sim-home-brand">{!isIOS && <><b>◉ Orbital Wallet</b><small>¡Hola, Prueba!</small></>}</div><div className="sim-home-top"><span>Hola, Prueba!</span><button>♧</button></div><div className="sim-balance"><small>Saldo disponible　◉</small><strong>Gs. {isIOS || !showBalance ? "••••••" : "65"}</strong>{!isIOS && <button className="sim-balance-visibility" type="button" aria-label={showBalance ? "Ocultar saldo" : "Mostrar saldo"} onClick={() => setShowBalance((shown) => !shown)}>{showBalance ? "◉" : "⊘"}</button>}</div><div className="sim-actions">{items.map(([key, icon, label]) => <button key={key} onClick={() => go(key === "transfer" ? (isIOS ? "transfer" : "send") : key)}><Icon>{icon}</Icon>{label}</button>)}</div><section className="sim-movements"><button className="sim-movement-heading" onClick={() => go("history")}>Últimos movimientos <b>›</b></button>{(isIOS ? ["Prueba", "Prueba"] : ["Prueba", "Prueba", "Prueba"]).map((name, index) => <button className="sim-movement-row" key={index} onClick={() => go("receipt")}><Icon>➤</Icon><span>{name}<small>{index === 0 ? "Transferencia recibida" : "Transferencia enviada"} · 20/10/26</small></span><b>{index % 2 ? "+ Gs. 40.000" : "− Gs. 40.000"}</b></button>)}</section><div className="sim-home-bottom-gap" /></>;
}

function SendAndroid({ go }) { return <Subpage title="Enviar" go={go}><h2>Cómo querés enviar dinero?</h2><p>Elegí el tipo de envío que querés realizar.</p><div className="sim-list-card"><button onClick={() => go("transfer")}><Icon>➤</Icon><span>Transferencia</span><b>›</b></button><button onClick={() => go("giroWallet")}><Icon>▣</Icon><span>Giro</span><b>›</b></button></div><BalanceFooter /></Subpage>; }

function TransferAndroid({ go }) { return <Subpage title="Transferir" go={go}><h2>Cómo querés transferir?</h2><p>Elegí cómo enviar dinero o buscá un contacto guardado.</p><div className="sim-list-card"><button onClick={() => go("alias")}><Icon>@</Icon><span>Con alias</span><b>›</b></button><button onClick={() => go("bank")}><Icon>▦</Icon><span>Con datos de una cuenta</span><b>›</b></button><button onClick={() => go("own")}><Icon>▱</Icon><span>A tus cuentas</span><b>›</b></button></div><small className="sim-section-label">A tus contactos</small><div className="sim-search">⌕ <span>Buscar por nombre o institución</span></div>{people.map((person, i) => <button className="sim-contact-row" key={i} onClick={() => go("transferAmount")}><i>PR</i>{person}<b>›</b></button>)}<BalanceFooter /></Subpage>; }

function GiroWallet({ go }) { return <Subpage title="Giros" go={go}><h2>A qué billetera querés girar?</h2><div className="sim-search">⌕ <span>Buscar billetera</span></div><div className="sim-list-card">{["Billetera A.j.", "Personal Pay", "TIGO MONEY", "Zimple"].map((wallet) => <button onClick={() => go("savedGiros")} key={wallet}><Icon>▣</Icon><span>{wallet}</span><b>›</b></button>)}</div><BalanceFooter /><button className="sim-primary" onClick={() => go("savedGiros")}>Enviar un giro</button></Subpage>; }

function Receipt({ go }) { return <Subpage title="Comprobante" go={go}><div className="sim-receipt"><b>◉<br />Orbital<br />Wallet</b><small>Comprobante de transferencia</small><hr /><small>Fecha</small><strong>20/10/2026 - 19:31</strong><small>Referencia</small><strong>OW-2026-10482</strong><big>Gs. 40.000</big><small>Origen</small><strong>Prueba</strong><small>Destino</small><strong>Prueba</strong><small>Estado</small><strong>Completada</strong></div><div className="sim-receipt-actions"><button onClick={() => go("home")}>Transferir</button><button>Compartir</button><button>Descargar</button></div></Subpage>; }

function HistoryScreen({ go }) { return <Subpage title="Historial" go={go}><h2>Historial</h2><div className="sim-list-card">{["Transferencia recibida", "Pago con QR", "Transferencia enviada"].map((title, i) => <button key={title} onClick={() => go("receipt")}><Icon>{i === 0 ? "↙" : "↗"}</Icon><span>{title}<small>Prueba · 20/10/2026</small></span><b>{i ? "−" : "+"} Gs. 40.000</b></button>)}</div></Subpage>; }

function QRScreen({ go }) { return <Subpage title="QR" go={go}><div className="sim-qr-screen"><div className="sim-qr-placeholder">▦</div><h2>Escaneá un código QR</h2><p>Pagá de forma fácil y segura con Orbital Wallet.</p><button className="sim-primary" onClick={() => go("pay")}>Ver pagos</button></div></Subpage>; }

function BalanceFooter() { return <div className="sim-balance-footer"><span>Saldo disponible</span><b>Gs. •••• ◉</b></div>; }

function OrbitalSignFlow({ screen, os, go, language, signActivated, onActivate, code, onCodeChange }) {
  const en = language === "en";
  const biometric = os === "ios" ? (en ? "Face ID or Touch ID" : "Face ID o Touch ID") : (en ? "Android biometrics" : "Biometría de Android");
  const title = {
    signIntro: en ? "Activate Orbital Sign" : "Activá Orbital Sign",
    signPassword: en ? "Confirm your password" : "Confirmá tu contraseña",
    signCode: en ? "Activation code" : "Código de activación",
    signBiometric: en ? "Confirm with biometrics" : "Confirmá con biometría",
    signSuccess: en ? "Orbital Sign activated" : "¡Orbital Sign activado!",
  }[screen];
  const step = { signIntro: 2, signPassword: 3, signCode: 4, signBiometric: 5 }[screen];
  return <div className="sim-sign-flow">
    <div className="sim-subnav"><button type="button" onClick={() => go("__back")}>‹</button><span>Orbital Sign</span><i /></div>
    <div className="sim-sign-content">
      {step && <small className="sim-sign-progress">{en ? `STEP ${step} OF 6` : `PASO ${step} DE 6`}</small>}
      <div className={`sim-sign-emblem${screen === "signSuccess" ? " is-success" : ""}`} aria-hidden="true">{screen === "signSuccess" ? "✓" : "♢"}</div>
      <h2>{title}</h2>
      {screen === "signIntro" && (signActivated ? <><p>{en ? "Orbital Sign is already active on this simulated phone." : "Orbital Sign ya está activo en este teléfono simulado."}</p><div className="sim-sign-status-card"><strong>✓ {en ? "This phone is linked" : "Este teléfono está vinculado"}</strong><span>{en ? "Transfers and payments can be authorized with biometrics." : "Podés autorizar transferencias y pagos con biometría."}</span></div></> : <>
        <p>{en ? "Link your phone to authorize transfers and payments using its biometrics. Activation takes about a minute." : "Vinculá tu teléfono para autorizar transferencias y pagos usando su biometría. La activación lleva aproximadamente un minuto."}</p>
        <small className="sim-sign-section-label">{en ? "BEFORE YOU START" : "ANTES DE EMPEZAR"}</small>
        <div className="sim-sign-checks"><div><b>↻</b><span><strong>{en ? "Updated app" : "La app actualizada"}</strong><small>{en ? "Version 1.7.0 or later" : "Versión 1.7.0 o posterior"}</small></span></div><div><b>✉</b><span><strong>{en ? "Email access" : "Acceso a tu correo"}</strong><small>{en ? "A six-digit code will be sent" : "Te enviaremos un código de 6 dígitos"}</small></span></div><div><b>◉</b><span><strong>{en ? "Biometrics configured" : "Biometría configurada"}</strong><small>{biometric}</small></span></div></div>
      </>)}
      {screen === "signPassword" && <><p>{en ? "For security, enter the password you use to sign in to Orbital Wallet." : "Por seguridad, ingresá la contraseña con la que entrás a Orbital Wallet."}</p><label className="sim-field">{en ? "Password" : "Contraseña"}<input type="password" placeholder="••••••••••" /></label></>}
      {screen === "signCode" && <><p>{en ? "Enter the six-digit code sent to the email registered to your account." : "Ingresá el código de 6 dígitos enviado al correo registrado en tu cuenta."}</p><div className="sim-sign-note">✉　{en ? "Code sent to p•••••@gmail.com" : "Enviamos el código a p•••••@gmail.com"}</div><label className="sim-field">{en ? "Activation code" : "Código de activación"}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => onCodeChange(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" /></label></>}
      {screen === "signBiometric" && <><p>{en ? "Approve this phone with its configured biometrics to link it to your account." : "Confirmá este teléfono con su biometría configurada para vincularlo a tu cuenta."}</p><div className="sim-sign-prompt"><span aria-hidden="true">◉</span><strong>{biometric}</strong><small>{en ? "Simulated device confirmation" : "Confirmación simulada del dispositivo"}</small></div></>}
      {screen === "signSuccess" && <><p>{en ? "From now on, authorize transfers and payments with biometrics on this phone." : "Desde ahora autorizás transferencias y pagos con biometría en este teléfono."}</p><div className="sim-sign-status-card"><strong>✓ {en ? "Orbital Sign · ACTIVE" : "Orbital Sign · ACTIVO"}</strong><span>{en ? "Your device is linked to your account." : "Tu dispositivo está vinculado a tu cuenta."}</span></div></>}
    </div>
    <div className="sim-sign-footer">
      {screen === "signIntro" && <button type="button" onClick={() => go(signActivated ? "profile" : "signPassword")}>{signActivated ? (en ? "Done" : "Entendido") : (en ? "Activate" : "Activar")}</button>}
      {screen === "signPassword" && <button type="button" onClick={() => go("signCode")}>{en ? "Continue" : "Continuar"}</button>}
      {screen === "signCode" && <button type="button" disabled={code.length !== 6} onClick={() => go("signBiometric")}>{en ? "Verify" : "Verificar"}</button>}
      {screen === "signBiometric" && <button type="button" onClick={() => { onActivate(); go("signSuccess"); }}>{en ? "Continue with biometrics" : "Continuar con biometría"}</button>}
      {screen === "signSuccess" && <button type="button" onClick={() => go("profile")}>{en ? "Done" : "Entendido"}</button>}
    </div>
  </div>;
}

function ScreenContent({ os, screen, go, language, onLanguageChange, functions, onFunctionAction, loggedIn, setLoggedIn, onLogout, signActivated, onSignActivate, signCode, onSignCodeChange }) {
  if (screen === "home") return <WalletHome os={os} go={go} />;
  if (screen === "welcome") return os === "ios" ? <IOSWelcome go={go} language={language} onLanguageChange={onLanguageChange} functions={functions} onFunctionAction={onFunctionAction} loggedIn={loggedIn} setLoggedIn={setLoggedIn} /> : <AndroidWelcome go={go} language={language} onLanguageChange={onLanguageChange} functions={functions} onFunctionAction={onFunctionAction} loggedIn={loggedIn} setLoggedIn={setLoggedIn} />;
  if (screen === "loginPassword" || screen === "changeAccount") return <IOSPasswordLogin go={go} language={language} onLanguageChange={onLanguageChange} onLogin={() => setLoggedIn(true)} />;
  if (screen === "profile") return <ProfileScreen os={os} go={go} onLogout={onLogout} signActivated={signActivated} />;
  if (screen.startsWith("sign")) return <OrbitalSignFlow screen={screen} os={os} go={go} language={language} signActivated={signActivated} onActivate={onSignActivate} code={signCode} onCodeChange={onSignCodeChange} />;
  if (screen === "personal") return <PersonalScreen go={go} />;
  if (screen === "transferAmount") return <TransferAmount go={go} />;
  if (screen === "transfer") return os === "ios" ? <TransfersIOS go={go} /> : <TransferAndroid go={go} />;
  if (screen === "send") return <SendAndroid go={go} />;
  if (screen === "alias") return <AliasForm go={go} />;
  if (screen === "bank") return <BankForm go={go} />;
  if (screen === "own") return <OwnAccounts go={go} os={os} />;
  if (screen === "help") return <HelpScreen go={go} />;
  if (screen === "receipt") return <Receipt go={go} />;
  if (screen === "history") return <HistoryScreen go={go} />;
  if (screen === "qr") return <QRScreen go={go} />;
  if (screen === "giroWallet") return <GiroWallet go={go} />;
  if (screen === "saved" || screen === "savedGiros") return <Subpage title={screen === "saved" ? "Giros" : "Giros guardados"} go={go}><h2>{screen === "saved" ? "Giros guardados" : "Giros guardados"}</h2><p>Tus destinatarios guardados aparecerán aquí.</p><div className="sim-empty-state"><Icon>♧</Icon><span>Todavía no hay giros guardados.</span></div><button className="sim-primary" onClick={() => go("transfer")}>Enviar un giro</button><BalanceFooter /></Subpage>;
  if (screen === "account") return <AccountDetails go={go} />;
  if (screen === "pay") return <Subpage title="Pagar" go={go}><h2>Qué querés pagar?</h2><div className="sim-list-card"><button><Icon>▣</Icon><span>Servicios<small>Facturas, cuotas, impuestos y más</small></span><b>›</b></button><button><Icon>▤</Icon><span>Tarjetas de bus</span><b>›</b></button><button onClick={() => go("recharge")}><Icon>＋</Icon><span>Recarga de saldo</span><b>›</b></button></div><BalanceFooter /></Subpage>;
  if (screen === "recharge") return <Subpage title="Recargas" go={go}><h2>Recargas guardadas</h2><div className="sim-empty-state">Todavía no tenés recargas guardadas.</div><BalanceFooter /><button className="sim-primary" onClick={() => go("pay")}>Recargar saldo</button></Subpage>;
  if (screen === "docs") return <Subpage title="Documentación" go={go}><h2>Documentación</h2><p>Consultá los documentos y condiciones de Orbital Wallet.</p><div className="sim-list-card">{["Términos y condiciones", "Política de privacidad", "Contrato bancario"].map((x) => <button key={x}><Icon>▤</Icon><span>{x}</span><b>›</b></button>)}</div></Subpage>;
  if (screen === "aliasDetail") return <div className="sim-alias-page"><div className="sim-subnav"><button onClick={() => go("__back")} type="button">‹</button><span>Mi alias</span><i /></div><div className="sim-alias-detail"><div className="sim-alias-success-icon" aria-hidden="true">✓</div><h2>Alias activo</h2><p>Tu alias bancario está activo y listo para recibir transferencias.</p><div className="sim-alias-details-card"><div><span>Tipo</span><b>Cédula de identidad</b></div><div><span>Valor</span><b>•••••••</b></div><div><span>Entidad</span><b>Prueba</b></div></div><div className="sim-alias-notice"><span aria-hidden="true">ⓘ</span><p>Si querés cambiar tu alias, primero debés eliminarlo y luego registrar uno nuevo.</p></div></div><div className="sim-alias-footer"><button className="sim-alias-delete" type="button">Eliminar alias</button></div></div>;
  if (screen === "password") return <Subpage title="Cambiar contraseña" go={go}><h2>Ingresá tu cédula</h2><p>Usá la cédula registrada para continuar.</p><label className="sim-field">Cédula de identidad<input value="•••••••" readOnly /></label><button className="sim-primary">Continuar</button></Subpage>;
  if (screen === "dateFormat") return <Subpage title="Formato de fecha" go={go}><h2>Seleccioná un formato de fecha</h2><div className="sim-list-card"><button>DD/MM/AA <b>●</b></button><button>MM/DD/AA <b>○</b></button></div></Subpage>;
  return <HelpScreen go={go} />;
}

export default function OrbitalWalletSimulatorPage({ content, getBrandStyles, Header, isAdmin = false }) {
  const [platform, setPlatform] = useState("ios");
  const [language, setLanguage] = useState("es");
  const [screen, setScreen] = useState("welcome");
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [loggedIn, setLoggedIn] = useState(false);
  const [screenHistory, setScreenHistory] = useState([]);
  const [signActivated, setSignActivated] = useState({ ios: false, android: false });
  const [signCode, setSignCode] = useState("");
  const [functions, setFunctions] = useState(() => ({ ios: DEFAULT_FUNCTIONS.ios.map((item) => ({ ...item })), android: DEFAULT_FUNCTIONS.android.map((item) => ({ ...item })) }));
  const [showEditor, setShowEditor] = useState(false);
  const [newFunction, setNewFunction] = useState({ label: "", labelEn: "", icon: "✦", target: "pay" });
  const [editorStatus, setEditorStatus] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [activeReference, setActiveReference] = useState(null);
  const go = (next) => {
    if (next === "__back") { setScreenHistory((history) => history.slice(0, -1)); setScreen(screenHistory.at(-1) || "home"); setActiveReference(null); return; }
    if (screen !== next) setScreenHistory((history) => [...history, screen]);
    setScreen(next);
  };
  useEffect(() => { applyPhoneTranslation(language); }, [language, screen, platform]);
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 30 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let disposed = false;
    fetch("/api/simulator-config", { cache: "no-cache" }).then((response) => response.ok ? response.json() : Promise.reject(new Error("No se pudo cargar la configuración."))).then((config) => {
      if (disposed) return;
      if (Array.isArray(config.ios) && Array.isArray(config.android)) setFunctions({ ios: config.ios, android: config.android });
      else {
        const local = readLocalSimulatorConfig();
        if (local) setFunctions(local);
      }
    }).catch(() => {
      const local = readLocalSimulatorConfig();
      if (!disposed && local) setFunctions(local);
    });
    return () => { disposed = true; };
  }, []);
  const persistFunctions = async (next) => {
    setFunctions(next);
    localStorage.setItem("orbital-wallet-simulator-config", JSON.stringify(next));
    setSavingConfig(true);
    setEditorStatus(language === "es" ? "Guardando cambios…" : "Saving changes…");
    try {
      const response = await fetch("/api/simulator-config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudieron guardar los cambios.");
      setEditorStatus(language === "es" ? "Cambios guardados." : "Changes saved.");
    } catch (error) {
      setEditorStatus(`${language === "es" ? "Guardado local; servidor:" : "Saved locally; server:"} ${error.message}`);
    } finally {
      setSavingConfig(false);
    }
  };
  const updateFunction = (id, changes) => {
    const next = { ...functions, [platform]: functions[platform].map((item) => item.id === id ? { ...item, ...changes } : item) };
    setFunctions(next);
  };
  const addFunction = (event) => {
    event.preventDefault();
    if (!newFunction.label.trim()) return;
    const item = { ...newFunction, id: `${platform}-${Date.now()}`, label: newFunction.label.trim(), labelEn: newFunction.labelEn.trim() || newFunction.label.trim(), enabled: true, references: [] };
    setFunctions({ ...functions, [platform]: [...functions[platform], item] });
    setNewFunction({ label: "", labelEn: "", icon: "✦", target: "pay" });
  };
  const removeFunction = (id) => {
    if (!window.confirm(language === "es" ? "¿Quitar esta función del simulador?" : "Remove this function from the simulator?")) return;
    setFunctions({ ...functions, [platform]: functions[platform].filter((item) => item.id !== id) });
  };
  const uploadReference = async (id, file) => {
    if (!file) return;
    setEditorStatus(language === "es" ? "Subiendo captura…" : "Uploading screenshot…");
    try {
      const response = await fetch("/api/documentos/imagen", { method: "POST", headers: { "Content-Type": file.type }, body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo subir la captura.");
      const next = { ...functions, [platform]: functions[platform].map((item) => item.id === id ? { ...item, references: [...(item.references || []), result.url] } : item) };
      await persistFunctions(next);
    } catch (error) {
      setEditorStatus(error.message || "No se pudo subir la captura.");
    }
  };
  const openFunction = (item) => {
    const target = ACTION_DESTINATIONS.some(([key]) => key === item.target) ? item.target : "home";
    setActiveReference(item.references?.[0] ? { url: item.references[0], target, actionId: item.id } : null);
    go(target);
  };
  const changePlatform = (os) => { setPlatform(os); setScreenHistory([]); setScreen("welcome"); setLoggedIn(false); setActiveReference(null); };
  const logout = () => { setLoggedIn(false); setScreenHistory([]); setScreen("welcome"); setActiveReference(null); };
  const displayTitle = language === "en" ? SCREEN_LABELS_EN[screen] || screen : (platform === "ios" ? IOS[screen] || screen : ANDROID[screen] || screen);
  const englishScreenInfo = platform === "android" && screen === "welcome"
    ? ["Sign-in screen", "Quick access to Send, Pay, QR, and Support. Your balance stays hidden until you sign in.", "Sign in · Switch account · Continue"]
    : platform === "android" && screen === "home"
      ? ["Wallet home", "Shows quick actions and recent activity. The balance remains masked until you tap its visibility control.", "Send · Pay · Account · History"]
      : SCREEN_INFO_EN[screen];
  const activeScreenInfo = (language === "en" ? englishScreenInfo : SCREEN_INFO[platform][screen]) || [displayTitle, language === "en" ? "Orbital Wallet app screen." : "Pantalla de la aplicación Orbital Wallet.", language === "en" ? "Interactive navigation" : "Navegación interactiva"];
  return <div className="app orbital-simulator-app" style={getBrandStyles(content)}>
    <Header content={{ ...content, headerSubtitle: "Simulador Orbital Wallet App" }} />
    <main className="orbital-simulator-page">
      <nav className="pay-nav wallet-module-nav"><a className="module-switch-link" href={isAdmin ? "/admin/wallet" : "/"}><span className="navigation-link-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m0 0 6 6m-6-6 6-6" /></svg></span><span>{language === "es" ? "Volver a Orbital Wallet" : "Back to Orbital Wallet"}</span></a><span>ORBITAL WALLET / {language === "es" ? "SIMULADOR" : "SIMULATOR"}</span></nav>
      <section className="orbital-simulator-heading" lang={language}><div><span className="pay-kicker">{language === "es" ? "VISTA INTERACTIVA DE REFERENCIA" : "INTERACTIVE REFERENCE"}</span><h1>Simulador Orbital Wallet App</h1><p>{language === "es" ? "Elegí el entorno y recorré sus pantallas. Los datos personales están reemplazados por “Prueba”." : "Choose a platform and explore its screens. Personal details are replaced with “Prueba”."}</p></div><div className="orbital-simulator-controls">{isAdmin && <button className="sim-editor-toggle" type="button" aria-expanded={showEditor} onClick={() => setShowEditor((open) => !open)}>{showEditor ? (language === "es" ? "Cerrar editor" : "Close editor") : (language === "es" ? "Editar simulador" : "Edit simulator")}</button>}<div className="orbital-platform-switch" role="tablist" aria-label={language === "es" ? "Sistema operativo" : "Operating system"}><button type="button" role="tab" aria-selected={platform === "ios"} className={platform === "ios" ? "is-active" : ""} onClick={() => changePlatform("ios")}>iOS</button><button type="button" role="tab" aria-selected={platform === "android"} className={platform === "android" ? "is-active" : ""} onClick={() => changePlatform("android")}>Android</button></div><button className="orbital-language-toggle" type="button" aria-label={language === "es" ? "Cambiar idioma" : "Change language"} aria-pressed={language === "en"} onClick={() => setLanguage((current) => current === "es" ? "en" : "es")}>{language === "es" ? "ES · Español" : "EN · English"}</button></div></section>
      {isAdmin && showEditor && <section className="simulator-editor" aria-label={language === "es" ? "Editor del simulador" : "Simulator editor"}>
        <div className="simulator-editor-header"><div><span>{language === "es" ? "PERSONALIZAR EXPERIENCIA" : "CUSTOMIZE EXPERIENCE"}</span><h2>{language === "es" ? `Funciones de ${platform === "ios" ? "iOS" : "Android"}` : `${platform === "ios" ? "iOS" : "Android"} functions`}</h2><p>{language === "es" ? "Agregá accesos, elegí a qué pantalla llevan y asociá capturas de referencia." : "Add shortcuts, choose their destination, and attach reference screenshots."}</p></div><button type="button" onClick={() => void persistFunctions(functions)} disabled={savingConfig}>{savingConfig ? (language === "es" ? "Guardando…" : "Saving…") : (language === "es" ? "Guardar cambios" : "Save changes")}</button></div>
        <form className="simulator-function-add" onSubmit={addFunction}><input aria-label={language === "es" ? "Nombre de la función" : "Function name"} placeholder={language === "es" ? "Nombre (ej. Recargar)" : "Name (e.g. Top up)"} value={newFunction.label} onChange={(event) => setNewFunction({ ...newFunction, label: event.target.value })} required /><input aria-label={language === "es" ? "Nombre en inglés" : "English name"} placeholder={language === "es" ? "Nombre en inglés (opcional)" : "English name"} value={newFunction.labelEn} onChange={(event) => setNewFunction({ ...newFunction, labelEn: event.target.value })} /><input aria-label={language === "es" ? "Ícono" : "Icon"} className="simulator-function-icon-input" maxLength={4} value={newFunction.icon} onChange={(event) => setNewFunction({ ...newFunction, icon: event.target.value })} /><select aria-label={language === "es" ? "Pantalla destino" : "Destination screen"} value={newFunction.target} onChange={(event) => setNewFunction({ ...newFunction, target: event.target.value })}>{ACTION_DESTINATIONS.map(([target, title]) => <option key={target} value={target}>{language === "en" ? SCREEN_LABELS_EN[target] || title : title}</option>)}</select><button type="submit">＋ {language === "es" ? "Agregar función" : "Add function"}</button></form>
        <div className="simulator-function-list">{functions[platform].length === 0 && <p className="simulator-editor-empty">{language === "es" ? "No hay funciones configuradas. Agregá una arriba para mostrarla en la bienvenida." : "No functions are configured. Add one above to show it on the welcome screen."}</p>}{functions[platform].map((item) => <article className="simulator-function-card" key={item.id}>
          <div className="simulator-function-fields"><label className="simulator-function-enabled"><input type="checkbox" checked={item.enabled} onChange={(event) => updateFunction(item.id, { enabled: event.target.checked })} />{language === "es" ? "Visible" : "Visible"}</label><input aria-label={language === "es" ? "Nombre de función" : "Function label"} value={item.label} onChange={(event) => updateFunction(item.id, { label: event.target.value })} /><input aria-label={language === "es" ? "Nombre en inglés" : "English label"} value={item.labelEn || ""} onChange={(event) => updateFunction(item.id, { labelEn: event.target.value })} /><input aria-label={language === "es" ? "Ícono de función" : "Function icon"} className="simulator-function-icon-input" maxLength={4} value={item.icon} onChange={(event) => updateFunction(item.id, { icon: event.target.value })} /><select aria-label={language === "es" ? "Pantalla de destino" : "Destination screen"} value={item.target} onChange={(event) => updateFunction(item.id, { target: event.target.value })}>{ACTION_DESTINATIONS.map(([target, title]) => <option key={target} value={target}>{language === "en" ? SCREEN_LABELS_EN[target] || title : title}</option>)}</select><button className="simulator-function-remove" type="button" onClick={() => removeFunction(item.id)}>{language === "es" ? "Quitar" : "Remove"}</button></div>
          <div className="simulator-reference-row"><div><strong>{language === "es" ? "Capturas asignadas" : "Assigned screenshots"}</strong><small>{language === "es" ? "Se muestran al abrir esta función." : "Shown when this function opens."}</small></div><label className="simulator-upload-reference">＋ {language === "es" ? "Agregar captura" : "Add screenshot"}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { void uploadReference(item.id, event.target.files?.[0]); event.target.value = ""; }} /></label></div>
          {item.references?.length > 0 && <div className="simulator-reference-gallery">{item.references.map((url, index) => <div key={`${url}-${index}`}><button type="button" className="simulator-reference-preview" onClick={() => { setScreen(item.target); setActiveReference({ url, target: item.target, actionId: item.id }); }}><img src={url} alt={`${language === "es" ? "Captura de referencia" : "Reference screenshot"} ${index + 1}`} /><span>{language === "es" ? "Ver en simulador" : "View in simulator"}</span></button><button type="button" className="simulator-reference-remove" aria-label={language === "es" ? "Quitar captura" : "Remove screenshot"} onClick={() => updateFunction(item.id, { references: item.references.filter((_, refIndex) => refIndex !== index) })}>×</button></div>)}</div>}
        </article>)}</div>
        {editorStatus && <p className="simulator-editor-status" role="status">{editorStatus}</p>}
      </section>}
      <section className={`orbital-simulator-stage sim-stage-${platform}`}>
        <div className="orbital-simulator-copy" lang={language}><span className="orbital-simulator-live"><i /> {language === "es" ? "ENTORNO" : "ENVIRONMENT"} {platform.toUpperCase()}</span><small className="simulator-current-screen">{language === "es" ? "PANTALLA ACTIVA" : "CURRENT SCREEN"} · {displayTitle.toUpperCase()}</small><h2>{activeScreenInfo[0]}</h2><p>{activeScreenInfo[1]}</p><div className="simulator-screen-actions"><small>{language === "es" ? "OPCIONES EN ESTA VISTA" : "OPTIONS ON THIS SCREEN"}</small><strong>{activeScreenInfo[2]}</strong></div><div className="orbital-simulator-legend"><span><i className="legend-coral" /> {language === "es" ? `Recorrido de ${platform === "ios" ? "iOS" : "Android"}` : `${platform === "ios" ? "iOS" : "Android"} app flow`}</span><span><i className="legend-green" /> {language === "es" ? "Datos personales protegidos" : "Personal data is protected"}</span></div></div>
        <div className={`orbital-phone-frame is-${platform}`} aria-label={`Simulador Orbital Wallet ${platform}`}>
          <div className="sim-device-screen">
            <div className="sim-status-bar"><span>{new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(currentTime)}</span><span>{platform === "ios" ? "▂ ▴ ◉ 51" : "◉ ▰ 37"}</span></div>
            <div className="sim-app-screen" lang={language}><div className="sim-content-scroll">{activeReference?.target === screen ? <div className="sim-reference-view"><button type="button" onClick={() => setActiveReference(null)}>{language === "es" ? "‹ Volver a la pantalla" : "‹ Back to screen"}</button><img src={activeReference.url} alt={language === "es" ? "Captura de referencia seleccionada" : "Selected reference screenshot"} /></div> : <ScreenContent os={platform} screen={screen} go={go} language={language} onLanguageChange={setLanguage} functions={functions[platform]} onFunctionAction={openFunction} loggedIn={loggedIn} setLoggedIn={setLoggedIn} onLogout={logout} signActivated={signActivated[platform]} onSignActivate={() => setSignActivated((current) => ({ ...current, [platform]: true }))} signCode={signCode} onSignCodeChange={setSignCode} />}</div>{screen !== "welcome" && screen !== "aliasDetail" && screen !== "transferAmount" && !screen.startsWith("sign") && activeReference?.target !== screen && <SimNav screen={screen} go={go} />}<div className="sim-system-home" /></div>
          </div>
        </div>
      </section>
      <p className="orbital-simulator-footnote">{language === "es" ? "Simulación visual. No procesa transferencias, pagos ni operaciones reales." : "Visual simulation. It does not process real transfers or payments."}</p>
    </main>
  </div>;
}

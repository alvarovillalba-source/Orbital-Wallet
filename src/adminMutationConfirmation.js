const CONFIRMED_ON_SERVER = new Map([
  ["/api/pay/guias", new Set(["PUT", "DELETE"])],
  ["/api/pay/guia-url", new Set(["POST"])],
  ["/api/pay/guia-archivo", new Set(["POST"])],
  ["/api/documentos/importar-individual", new Set(["POST"])],
]);

function passwordDialog() {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "admin-mutation-password-dialog";
    const form = document.createElement("form");
    form.method = "dialog";
    const eyebrow = document.createElement("small");
    eyebrow.textContent = "CONFIRMACIÓN ADMINISTRATIVA";
    const title = document.createElement("h2");
    title.textContent = "Confirmá la modificación";
    const description = document.createElement("p");
    description.textContent = "Ingresá tu contraseña de administrador para continuar.";
    const label = document.createElement("label");
    label.textContent = "Contraseña de administrador";
    const input = document.createElement("input");
    input.type = "password";
    input.name = "admin-password";
    input.autocomplete = "current-password";
    input.required = true;
    label.append(input);
    const actions = document.createElement("div");
    actions.className = "admin-mutation-password-actions";
    const confirm = document.createElement("button");
    confirm.type = "submit";
    confirm.textContent = "Confirmar";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "is-secondary";
    cancel.textContent = "Cancelar";
    actions.append(confirm, cancel);
    form.append(eyebrow, title, description, label, actions);
    dialog.append(form);
    document.body.append(dialog);

    let finished = false;
    const finish = (password) => {
      if (finished) return;
      finished = true;
      dialog.close();
      dialog.remove();
      resolve(password);
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (input.value) finish(input.value);
      else input.focus();
    });
    cancel.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("close", () => finish(null));
    dialog.showModal();
    input.focus();
  });
}

export function installAdminMutationConfirmation() {
  const originalFetch = window.fetch;
  const boundFetch = originalFetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const requestUrl = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const url = new URL(requestUrl, window.location.href);
    const method = String(init.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    const isAdmin = localStorage.getItem("orbital-wallet-admin-session-role") === "administrador";
    // Password rotation is a self-service endpoint; its server handler checks
    // the user's current password unless this is the required first-time change.
    const authLifecycle = ["/api/auth/login", "/api/auth/logout", "/api/auth/change-password"].includes(url.pathname);
    const requestHeaders = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init.headers || {}).forEach((value, key) => requestHeaders.set(key, value));
    const confirmedByEndpoint = CONFIRMED_ON_SERVER.get(url.pathname)?.has(method);
    const alreadyConfirmed = requestHeaders.has("X-Admin-Password");
    if (!url.pathname.startsWith("/api/") || !isMutation || !isAdmin || authLifecycle || confirmedByEndpoint || alreadyConfirmed) {
      return boundFetch(input, init);
    }

    const password = await passwordDialog();
    if (password === null) return new Response(JSON.stringify({ error: "Operación cancelada." }), { status: 401, headers: { "Content-Type": "application/json" } });
    requestHeaders.set("X-Admin-Password", encodeURIComponent(password));
    if (input instanceof Request) return boundFetch(new Request(input, { ...init, headers: requestHeaders }));
    return boundFetch(input, { ...init, headers: requestHeaders });
  };
  return () => { window.fetch = originalFetch; };
}

import { useCallback, useRef, useState } from "react";

export function useAdminPasswordConfirm() {
  const [request, setRequest] = useState(null);
  const resolver = useRef(null);

  const requestPassword = useCallback((description) => new Promise((resolve) => {
    resolver.current = resolve;
    setRequest({ description });
  }), []);

  const finish = (password) => {
    resolver.current?.(password);
    resolver.current = null;
    setRequest(null);
  };

  const passwordDialog = request && <div className="pay-confirm-backdrop" role="presentation">
    <form className="pay-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-password-confirm-title" onSubmit={(event) => { event.preventDefault(); finish(new FormData(event.currentTarget).get("adminPassword")); }}>
      <span className="pay-kicker">CONFIRMACIÓN ADMINISTRATIVA</span>
      <h2 id="admin-password-confirm-title">Confirmá la acción</h2>
      <p>{request.description}</p>
      <label>Contraseña de administrador<input type="password" name="adminPassword" required autoFocus autoComplete="current-password" /></label>
      <div className="pay-edit-request-actions"><button type="submit">Confirmar</button><button type="button" className="is-secondary" onClick={() => finish(null)}>Cancelar</button></div>
    </form>
  </div>;

  return { requestPassword, passwordDialog };
}

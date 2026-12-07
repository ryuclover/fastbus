"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { api } from "@/lib/client/api-client";

type EmailStatus = {
  configured: boolean;
  address: string;
  verified: boolean;
  enabled: boolean;
  pendingCode: boolean;
};

export function EmailNotifications() {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setStatus(await api<EmailStatus>("/api/email"));
    } catch {
      /* the panel stays usable without this card */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(input: Record<string, string>, after?: () => void) {
    setBusy(true);
    setError("");
    try {
      setStatus(
        await api<EmailStatus>(
          "/api/email",
          "POST",
          input,
          "Não foi possível concluir.",
        ),
      );
      after?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setBusy(false);
    }
  }
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    void act({ action: "confirm", code }, () => setCode(""));
  };
  if (!status) return null;
  return (
    <section className="fb-panel fb-whatsapp">
      <div className="fb-mini-icon">
        <Mail size={23} />
      </div>
      <span className="fb-eyebrow">AVISOS POR E-MAIL</span>
      <h3>Receba também no e-mail</h3>
      <p className="fb-muted">
        Enviamos para <strong>{status.address}</strong>, o e-mail da sua conta.
        Não precisa de WhatsApp e funciona mesmo com o celular desligado.
      </p>
      <span className={`fb-badge ${status.enabled ? "active" : ""}`}>
        <span className="fb-dot" />
        {status.enabled
          ? "Ativo"
          : status.verified
            ? "Pausado"
            : "Não confirmado"}
      </span>
      {!status.configured && (
        <p className="fb-fine">
          O envio de e-mail ainda não foi configurado neste servidor.
        </p>
      )}
      {status.configured && !status.verified && !status.pendingCode && (
        <button
          className="fb-primary"
          disabled={busy}
          onClick={() => void act({ action: "request" })}
        >
          Enviar código de confirmação
        </button>
      )}
      {status.configured && !status.verified && status.pendingCode && (
        <form onSubmit={confirm}>
          <label className="fb-fine" htmlFor="email-code">
            Digite o código de 6 dígitos que enviamos
          </label>
          <input
            id="email-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            required
          />
          <button className="fb-primary" disabled={busy || code.length !== 6}>
            Confirmar e ativar
          </button>
          <button
            type="button"
            className="fb-text-button"
            disabled={busy}
            onClick={() => void act({ action: "request" })}
          >
            Reenviar código
          </button>
        </form>
      )}
      {status.verified && (
        <button
          className="fb-text-button"
          disabled={busy}
          onClick={() =>
            void act({ action: status.enabled ? "disable" : "enable" })
          }
        >
          {status.enabled
            ? "Pausar avisos por e-mail"
            : "Reativar avisos por e-mail"}
        </button>
      )}
      {error && (
        <p className="fb-message error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  HardDrive,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';

interface CallbackUrlSet {
  active: string;
  dev: string;
  shared: string;
}

interface OAuthProviderItem {
  id: 'ctrader' | 'alpaca' | 'youtube' | 'google_drive';
  displayName: string;
  authMode: string;
  description: string;
  configured: boolean;
  connected: boolean;
  clientManaged?: boolean;
  accountLabel?: string;
  connectedAt?: number | null;
  expiresAt?: number | null;
  authUrlEndpoint?: string;
  statusEndpoint?: string;
  logoutEndpoint?: string;
  callbackUrls?: CallbackUrlSet;
  requiredEnvVars: string[];
  dashboardUrl?: string;
}

interface NonOAuthIntegrationItem {
  id: string;
  displayName: string;
  authCategory: 'HMAC_OR_API_KEY_ONLY' | 'PUBLIC_KEYLESS';
  configured: boolean;
  reason: string;
}

interface IntegrationsCatalogResponse {
  success: boolean;
  oauthProviders: OAuthProviderItem[];
  nonOAuthIntegrations: NonOAuthIntegrationItem[];
}

export interface OAuthIntegrationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  driveConnected: boolean;
  onOpenDriveModal: () => void;
  onStatusChange?: (connectedCount: number) => void;
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return typeof window !== 'undefined' && origin === window.location.origin;
}

export const OAuthIntegrationsModal: React.FC<OAuthIntegrationsModalProps> = ({
  isOpen,
  onClose,
  driveConnected,
  onOpenDriveModal,
  onStatusChange,
}) => {
  const [oauthProviders, setOauthProviders] = useState<OAuthProviderItem[]>([]);
  const [nonOAuthIntegrations, setNonOAuthIntegrations] = useState<NonOAuthIntegrationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/oauth/integrations', { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as IntegrationsCatalogResponse;
      if (data.success) {
        const providers = data.oauthProviders || [];
        setOauthProviders(providers);
        setNonOAuthIntegrations(data.nonOAuthIntegrations || []);
        const count =
          providers.filter((p) => (p.id === 'google_drive' ? driveConnected : p.connected)).length;
        onStatusChange?.(count);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'OAuth-Status konnte nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, [driveConnected, onStatusChange]);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      void fetchCatalog();
    }
  }, [isOpen, fetchCatalog]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setBusyProvider(null);
        setError(null);
        void fetchCatalog();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setBusyProvider(null);
        setError(String(event.data?.error || 'OAuth-Authentifizierung fehlgeschlagen.'));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [fetchCatalog, stopPolling]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleConnect = async (provider: OAuthProviderItem) => {
    if (provider.id === 'google_drive') {
      onClose();
      onOpenDriveModal();
      return;
    }
    if (!provider.authUrlEndpoint) return;

    setError(null);
    setBusyProvider(provider.id);
    try {
      const res = await fetch(provider.authUrlEndpoint, { credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        authUrl?: string;
        error?: string;
      };
      const targetUrl = data.url || data.authUrl;
      if (!res.ok || !targetUrl) {
        throw new Error(data.error || 'OAuth-Autorisierungs-URL konnte nicht erzeugt werden.');
      }

      // Open the external OAuth provider authorization URL directly (never a container route)
      const popup = window.open(targetUrl, `omega_oauth_${provider.id}`, 'width=600,height=720');
      if (!popup) {
        setBusyProvider(null);
        setError('Pop-up wurde blockiert. Bitte Pop-ups für diese Seite erlauben.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setBusyProvider(null);
        void fetchCatalog();
      }, 500);
    } catch (err: unknown) {
      setBusyProvider(null);
      setError(err instanceof Error ? err.message : 'OAuth-Verbindung fehlgeschlagen.');
    }
  };

  const handleDisconnect = async (provider: OAuthProviderItem) => {
    if (!provider.logoutEndpoint) return;
    setError(null);
    setBusyProvider(provider.id);
    try {
      const res = await fetch(provider.logoutEndpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Trennung fehlgeschlagen (HTTP ${res.status})`);
      }
      await fetchCatalog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'OAuth-Trennung fehlgeschlagen.');
    } finally {
      setBusyProvider(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#0B0F17] border border-[#1B2230] shadow-2xl flex flex-col font-mono text-[#E6EDF3]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#1B2230] bg-[#07090E]">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-[#00E5FF]" />
            <div>
              <h2 className="text-xs font-bold tracking-wider uppercase text-[#E6EDF3]">
                OAuth 2.0 API-Integrationen
              </h2>
              <p className="text-[10px] text-[#8B95A5]">
                Serverseitige OAuth-Token-Verwaltung (HttpOnly Cookies, CSRF-State, PKCE)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchCatalog()}
              disabled={loading}
              className="px-2 py-1 text-[10px] bg-[#111622] border border-[#1B2230] text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Aktualisieren</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#8B95A5] hover:text-[#E6EDF3]"
              aria-label="Schließen"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 space-y-5">
          {error && (
            <div
              role="alert"
              className="px-3 py-2 text-[11px] bg-[#F23645]/10 border border-[#F23645]/40 text-[#F23645]"
            >
              {error}
            </div>
          )}

          {/* OAuth 2.0 Providers */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#00E5FF] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>OAuth 2.0 fähige API-Integrationen</span>
              </h3>
              <span className="text-[10px] text-[#8B95A5]">
                Tokens bleiben ausschließlich auf dem Server
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {oauthProviders.map((provider) => {
                const isConnected =
                  provider.id === 'google_drive' ? driveConnected : provider.connected;
                const isBusy = busyProvider === provider.id;

                return (
                  <div
                    key={provider.id}
                    className="p-3 bg-[#07090E] border border-[#1B2230] flex flex-col justify-between gap-2.5"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {provider.id === 'google_drive' ? (
                            <HardDrive className="w-3.5 h-3.5 text-[#3B82F6]" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5 text-[#00E5FF]" />
                          )}
                          <span className="text-xs font-bold text-[#E6EDF3]">
                            {provider.displayName}
                          </span>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 text-[9px] font-bold uppercase border ${
                            isConnected
                              ? 'bg-[#089981]/15 text-[#089981] border-[#089981]/40'
                              : provider.configured
                                ? 'bg-[#00E5FF]/10 text-[#00E5FF] border-[#00E5FF]/30'
                                : 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30'
                          }`}
                        >
                          {isConnected
                            ? 'VERBUNDEN'
                            : provider.configured
                              ? 'BEREIT'
                              : 'SECRETS FEHLEN'}
                        </span>
                      </div>

                      <p className="text-[10px] text-[#8B95A5] leading-relaxed">
                        {provider.description}
                      </p>

                      {provider.accountLabel && isConnected && (
                        <div className="text-[10px] text-[#089981] flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{provider.accountLabel}</span>
                        </div>
                      )}

                      {provider.requiredEnvVars.length > 0 && !provider.configured && (
                        <div className="text-[10px] text-[#F59E0B] bg-[#F59E0B]/5 border border-[#F59E0B]/20 px-2 py-1">
                          Settings &gt; Secrets: {provider.requiredEnvVars.join(', ')}
                        </div>
                      )}

                      {provider.callbackUrls && (
                        <div className="space-y-1 pt-1 border-t border-[#1B2230]/70">
                          <div className="text-[9px] uppercase text-[#8B95A5]">
                            Callback-URLs (Dev &amp; Shared)
                          </div>
                          {[
                            { label: 'Dev', url: provider.callbackUrls.dev, key: `${provider.id}-dev` },
                            { label: 'Shared', url: provider.callbackUrls.shared, key: `${provider.id}-shared` },
                          ].map((row) => (
                            <div
                              key={row.key}
                              className="flex items-center justify-between gap-1.5 bg-[#0B0F17] border border-[#1B2230] px-1.5 py-0.5 text-[9px]"
                            >
                              <span className="text-[#8B95A5] shrink-0">{row.label}:</span>
                              <span className="truncate text-[#C9D1D9] select-all">{row.url}</span>
                              <button
                                type="button"
                                onClick={() => void handleCopy(row.key, row.url)}
                                className="text-[#8B95A5] hover:text-[#00E5FF] shrink-0"
                                title="URL kopieren"
                              >
                                {copiedKey === row.key ? (
                                  <CheckCircle2 className="w-3 h-3 text-[#089981]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      {provider.dashboardUrl ? (
                        <a
                          href={provider.dashboardUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1"
                        >
                          <span>Provider-Portal</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      ) : (
                        <span />
                      )}

                      <div className="flex items-center gap-1.5">
                        {isConnected && provider.logoutEndpoint && (
                          <button
                            type="button"
                            onClick={() => void handleDisconnect(provider)}
                            disabled={isBusy}
                            className="px-2 py-1 text-[10px] bg-[#111622] border border-[#F23645]/40 text-[#F23645] hover:bg-[#F23645]/10 flex items-center gap-1 disabled:opacity-50"
                          >
                            <LogOut className="w-3 h-3" />
                            <span>Trennen</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleConnect(provider)}
                          disabled={isBusy || (!provider.configured && !provider.clientManaged)}
                          className="px-2.5 py-1 text-[10px] font-bold uppercase bg-[#00E5FF]/15 border border-[#00E5FF]/50 text-[#00E5FF] hover:bg-[#00E5FF]/25 disabled:opacity-40"
                        >
                          {isBusy
                            ? 'Verbinde...'
                            : provider.id === 'google_drive'
                              ? isConnected
                                ? 'Verwalten'
                                : 'Drive öffnen'
                              : isConnected
                                ? 'Neu verbinden'
                                : 'Per OAuth verbinden'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Non-OAuth & Public Integrations Transparency Table */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#8B95A5] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Weitere APIs (ohne Upstream-OAuth / Public Keyless)</span>
            </h3>
            <div className="border border-[#1B2230] divide-y divide-[#1B2230]/70 bg-[#07090E]">
              {nonOAuthIntegrations.map((item) => (
                <div
                  key={item.id}
                  className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[10px]"
                >
                  <div>
                    <span className="font-bold text-[#E6EDF3]">{item.displayName}</span>
                    <p className="text-[#8B95A5]">{item.reason}</p>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 text-[9px] font-bold uppercase border self-start sm:self-center shrink-0 ${
                      item.authCategory === 'PUBLIC_KEYLESS'
                        ? 'bg-[#089981]/10 text-[#089981] border-[#089981]/30'
                        : item.configured
                          ? 'bg-[#00E5FF]/10 text-[#00E5FF] border-[#00E5FF]/30'
                          : 'bg-[#111622] text-[#8B95A5] border-[#1B2230]'
                    }`}
                  >
                    {item.authCategory === 'PUBLIC_KEYLESS'
                      ? 'PUBLIC KEYLESS'
                      : item.configured
                        ? 'SERVER-SECRET AKTIV'
                        : 'NUR HMAC / API-KEY'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

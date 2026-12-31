import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import { ExternalLink, ShieldCheck } from 'lucide-react';

interface PionexApiQrHelperProps {
  apiManagementUrl: string;
  tradeKeysConfigured: boolean;
  readOnlyKeysConfigured: boolean;
}

export const PionexApiQrHelper: React.FC<PionexApiQrHelperProps> = ({
  apiManagementUrl,
  tradeKeysConfigured,
  readOnlyKeysConfigured,
}) => {
  const qrMatrix = useMemo(() => {
    try {
      const qr = QRCode.create(apiManagementUrl, { errorCorrectionLevel: 'M' });
      const size = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (qr.modules.get(x, y)) {
            cells.push({ x, y });
          }
        }
      }
      return { size, cells };
    } catch {
      return null;
    }
  }, [apiManagementUrl]);

  return (
    <div className="bg-[#0C1017] border border-[#1B2230] p-2.5 space-y-2 text-[10px]">
      <div className="flex items-center justify-between border-b border-[#1B2230] pb-1">
        <span className="font-bold text-[#00E5FF] uppercase">
          Pionex App QR-Deep-Link & Trade-Key-Setup
        </span>
        <a
          href={apiManagementUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#00E5FF] hover:underline flex items-center gap-1"
        >
          <span>API-Verwaltung</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </a>
      </div>

      <div className="flex items-start gap-3">
        {qrMatrix && (
          <div
            className="bg-white p-1.5 shrink-0 border border-[#1B2230]"
            title={`QR-Deep-Link zu ${apiManagementUrl}`}
          >
            <svg
              width={92}
              height={92}
              viewBox={`0 0 ${qrMatrix.size} ${qrMatrix.size}`}
              shapeRendering="crispEdges"
              role="img"
              aria-label="QR-Code zur Pionex API-Verwaltung"
            >
              <rect width={qrMatrix.size} height={qrMatrix.size} fill="#FFFFFF" />
              {qrMatrix.cells.map((c, idx) => (
                <rect key={idx} x={c.x} y={c.y} width={1} height={1} fill="#07090E" />
              ))}
            </svg>
          </div>
        )}

        <div className="space-y-1.5 text-[#C9D1D9] leading-relaxed">
          <div className="text-[#F59E0B] font-semibold">
            Kein Barcode-Login über Drittanbieter: Pionex unterstützt keinen öffentlichen OAuth-2.0- oder App-QR-Login.
          </div>
          <div>
            Dieser QR-Code öffnet am Smartphone direkt <span className="text-[#00E5FF]">pionex.com/my-account/api</span>.
            Erstelle dort einen separaten Trade-API-Key (<span className="text-white">Lesen + Trading AN</span>,{' '}
            <span className="text-[#F23645]">Auszahlungen AUS</span>) und hinterlege ihn serverseitig in{' '}
            <span className="text-white">Settings &gt; Secrets</span>:
          </div>
          <div className="bg-[#07090E] border border-[#1B2230] px-2 py-1 font-mono text-[9px] text-[#00E5FF]">
            PIONEX_TRADE_API_KEY · PIONEX_TRADE_API_SECRET
          </div>
          <div className="flex items-center gap-3 pt-0.5 text-[9px]">
            <span className={tradeKeysConfigured ? 'text-[#089981]' : 'text-[#8B95A5]'}>
              <ShieldCheck className="w-3 h-3 inline mr-0.5" />
              Trade-Keys: {tradeKeysConfigured ? 'Konfiguriert' : 'Fehlen (nur Dry-Run)'}
            </span>
            <span className={readOnlyKeysConfigured ? 'text-[#089981]' : 'text-[#8B95A5]'}>
              Read-Only Wallet-Key: {readOnlyKeysConfigured ? 'Getrennt aktiv' : 'Nicht gesetzt'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

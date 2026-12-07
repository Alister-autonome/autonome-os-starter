import type { ArtworkKey } from "./types.js";

const ARTWORKS: Record<ArtworkKey, string> = {
  "studio-arch": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <defs>
      <linearGradient id="sa-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f6f4ef"/>
        <stop offset="100%" stop-color="#e5e0d5"/>
      </linearGradient>
    </defs>
    <rect width="800" height="500" fill="url(#sa-bg)"/>
    <circle cx="620" cy="140" r="110" fill="#2563eb" opacity=".12"/>
    <rect x="90" y="95" width="380" height="310" rx="22" fill="#ffffff" stroke="#d6d0c4" stroke-width="2"/>
    <rect x="122" y="130" width="160" height="16" rx="8" fill="#141413"/>
    <rect x="122" y="160" width="290" height="10" rx="5" fill="#7c776e" opacity=".45"/>
    <rect x="122" y="182" width="240" height="10" rx="5" fill="#7c776e" opacity=".32"/>
    <rect x="122" y="222" width="140" height="44" rx="22" fill="#2563eb"/>
    <rect x="280" y="222" width="140" height="44" rx="22" fill="#f1efe9" stroke="#d6d0c4"/>
    <path d="M122 330 Q260 270 390 340 T690 280" fill="none" stroke="#2563eb" stroke-width="4" opacity=".65"/>
    <rect x="500" y="185" width="210" height="220" rx="20" fill="#141413"/>
    <circle cx="605" cy="260" r="36" fill="#2563eb"/>
    <rect x="540" y="320" width="130" height="12" rx="6" fill="#ffffff" opacity=".85"/>
    <rect x="556" y="346" width="98" height="10" rx="5" fill="#ffffff" opacity=".4"/>
  </svg>`,

  "prism-mesh": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <defs>
      <linearGradient id="pm-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#eef2ff"/>
        <stop offset="55%" stop-color="#e0e7ff"/>
        <stop offset="100%" stop-color="#f0f9ff"/>
      </linearGradient>
    </defs>
    <rect width="800" height="500" fill="url(#pm-bg)"/>
    <g stroke="#3b63fb" stroke-opacity=".14" stroke-width="1">
      <line x1="0" y1="100" x2="800" y2="100"/>
      <line x1="0" y1="200" x2="800" y2="200"/>
      <line x1="0" y1="300" x2="800" y2="300"/>
      <line x1="0" y1="400" x2="800" y2="400"/>
      <line x1="160" y1="0" x2="160" y2="500"/>
      <line x1="320" y1="0" x2="320" y2="500"/>
      <line x1="480" y1="0" x2="480" y2="500"/>
      <line x1="640" y1="0" x2="640" y2="500"/>
    </g>
    <rect x="130" y="95" width="540" height="310" rx="20" fill="#ffffff" stroke="#c7d2fe" stroke-width="2"/>
    <circle cx="165" cy="130" r="6" fill="#ef4444"/>
    <circle cx="187" cy="130" r="6" fill="#f59e0b"/>
    <circle cx="209" cy="130" r="6" fill="#10b981"/>
    <rect x="260" y="122" width="220" height="16" rx="8" fill="#eef2ff"/>
    <rect x="165" y="170" width="190" height="190" rx="14" fill="#3b63fb" opacity=".1"/>
    <path d="M195 315 L245 255 L285 280 L330 215" fill="none" stroke="#3b63fb" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="385" y="176" width="245" height="28" rx="8" fill="#0f172a"/>
    <rect x="385" y="220" width="210" height="14" rx="7" fill="#64748b" opacity=".45"/>
    <rect x="385" y="246" width="180" height="14" rx="7" fill="#64748b" opacity=".3"/>
    <rect x="385" y="294" width="135" height="44" rx="22" fill="#3b63fb"/>
  </svg>`,

  "noir-monolith": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <rect width="800" height="500" fill="#0b0d12"/>
    <circle cx="580" cy="150" r="170" fill="#d4af37" opacity=".12"/>
    <rect x="110" y="88" width="260" height="324" rx="18" fill="#141821" stroke="#2c3345" stroke-width="2"/>
    <rect x="148" y="135" width="90" height="10" rx="5" fill="#d4af37"/>
    <rect x="148" y="168" width="170" height="18" rx="4" fill="#f8fafc"/>
    <rect x="148" y="198" width="140" height="12" rx="4" fill="#94a3b8" opacity=".6"/>
    <rect x="148" y="255" width="184" height="110" rx="12" fill="#0f131b" stroke="#2c3345"/>
    <rect x="420" y="130" width="270" height="240" rx="18" fill="#141821" stroke="#d4af37" stroke-opacity=".5" stroke-width="1.5"/>
    <circle cx="555" cy="230" r="56" fill="none" stroke="#d4af37" stroke-width="4"/>
    <circle cx="555" cy="230" r="24" fill="#d4af37"/>
    <rect x="470" y="316" width="170" height="12" rx="6" fill="#f8fafc" opacity=".8"/>
  </svg>`,

  "atlas-grid": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <rect width="800" height="500" fill="#eef3f1"/>
    <rect x="85" y="75" width="630" height="64" rx="16" fill="#ffffff" stroke="#d1ddd8"/>
    <rect x="115" y="98" width="240" height="18" rx="9" fill="#057a55" opacity=".2"/>
    <rect x="575" y="92" width="110" height="30" rx="15" fill="#057a55"/>
    <g fill="#ffffff" stroke="#d1ddd8" stroke-width="1.5">
      <rect x="85" y="164" width="194" height="245" rx="16"/>
      <rect x="303" y="164" width="194" height="245" rx="16"/>
      <rect x="521" y="164" width="194" height="245" rx="16"/>
    </g>
    <rect x="109" y="190" width="76" height="22" rx="11" fill="#d1fae5"/>
    <rect x="327" y="190" width="76" height="22" rx="11" fill="#dbeafe"/>
    <rect x="545" y="190" width="76" height="22" rx="11" fill="#fef3c7"/>
    <rect x="109" y="234" width="146" height="14" rx="7" fill="#111827"/>
    <rect x="327" y="234" width="146" height="14" rx="7" fill="#111827"/>
    <rect x="545" y="234" width="146" height="14" rx="7" fill="#111827"/>
    <rect x="109" y="264" width="120" height="10" rx="5" fill="#6b7280" opacity=".4"/>
    <rect x="327" y="264" width="120" height="10" rx="5" fill="#6b7280" opacity=".4"/>
    <rect x="545" y="264" width="120" height="10" rx="5" fill="#6b7280" opacity=".4"/>
  </svg>`,

  "kanso-wave": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <rect width="800" height="500" fill="#fafafa"/>
    <circle cx="620" cy="240" r="145" fill="#dc2626" opacity=".1"/>
    <circle cx="620" cy="240" r="78" fill="#dc2626"/>
    <rect x="115" y="120" width="320" height="22" rx="6" fill="#18181b"/>
    <rect x="115" y="160" width="260" height="22" rx="6" fill="#18181b"/>
    <rect x="115" y="210" width="300" height="12" rx="6" fill="#71717a" opacity=".5"/>
    <rect x="115" y="234" width="240" height="12" rx="6" fill="#71717a" opacity=".4"/>
    <rect x="115" y="286" width="148" height="44" rx="22" fill="#18181b"/>
    <line x1="115" y1="378" x2="435" y2="378" stroke="#e4e4e7" stroke-width="2"/>
  </svg>`,

  "kinetic-pulse": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
    <rect width="800" height="500" fill="#fff7ed"/>
    <rect x="75" y="80" width="650" height="340" rx="28" fill="#111111"/>
    <rect x="120" y="130" width="130" height="28" rx="14" fill="#ea580c"/>
    <rect x="120" y="182" width="380" height="28" rx="6" fill="#ffffff"/>
    <rect x="120" y="224" width="310" height="24" rx="6" fill="#ffffff" opacity=".8"/>
    <rect x="120" y="276" width="190" height="48" rx="24" fill="#ea580c"/>
    <path d="M510 310 L555 210 L595 270 L640 165 L680 245" fill="none" stroke="#fb923c" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
};

export function artworkSvg(key: ArtworkKey): string {
  return ARTWORKS[key] ?? ARTWORKS["studio-arch"];
}

export function artworkDataUri(key: ArtworkKey): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(artworkSvg(key))}`;
}

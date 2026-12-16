import { Cog, Folder, MessageCircle, Video } from "lucide-react";
import type { Ref } from "react";

function FinderIcon() {
  return <svg viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#ecf7ff" d="M28 0H48V48H25Q21 39 21 29H14Q14 15 28 0" />
    <path fill="none" stroke="#07355b" strokeWidth="2.2" strokeLinecap="round" d="M11 14v5m24-5v5M7 31Q22 43 40 29" />
  </svg>;
}

function SafariIcon() {
  return <svg viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="compass" x2="0" y2="1">
        <stop stopColor="#26dcfa" /><stop offset="1" stopColor="#075ef2" />
      </linearGradient>
    </defs>
    <circle cx="24" cy="24" r="21.6" fill="url(#compass)" />
    <circle cx="24" cy="24" r="19" fill="none" stroke="white" strokeWidth="3" strokeDasharray=".7 1.79" />
    <g transform="rotate(43 24 24)">
      <path fill="white" d="M20 24H28L24 46Z" /><path fill="#c4d0e2" d="M24 24H28L24 46Z" />
      <path fill="#ff2533" d="M20 24H28L24 2Z" /><path fill="#ca192a" d="M24 24H28L24 2Z" />
    </g>
  </svg>;
}

function PhotosIcon() {
  return <svg viewBox="0 0 48 48" aria-hidden="true">
    {["#ffa000", "#ff6300", "#ef164e", "#ad36c2", "#226af6", "#00bfcb", "#64c336", "#ffdb00"].map((color, i) =>
      <ellipse key={color} transform={`rotate(${45 * i} 24 24)`} cx="24" cy="13" rx="5.7" ry="10" fill={color} opacity=".82" />)}
  </svg>;
}

// The desktop is a frame for the website. Safari is the only launchable app.
export function DesktopDock({ launcher, running, onOpen }: {
  launcher: Ref<HTMLButtonElement>; running: boolean; onOpen: () => void;
}) {
  return <div className="lv-dock">
    <span className="finder" aria-hidden="true" data-running="true"><FinderIcon /></span>
    <span className="launchpad" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</span>
    <button ref={launcher} aria-label="Show Safari preview" data-running={running} onClick={onOpen}><SafariIcon /></button>
    <span className="messages" aria-hidden="true"><MessageCircle fill="white" strokeWidth={0} /></span>
    <span className="mail" aria-hidden="true"><svg viewBox="0 0 48 48">
      <rect x="5" y="10" rx="4" width="38" height="28" fill="white" />
      <path d="M5 12L21 26Q24 29 27 26L43 12M5 36L19 24M43 36L29 24" stroke="#208bfd" strokeWidth="1.4" fill="none" />
    </svg></span>
    <span className="photos" aria-hidden="true"><PhotosIcon /></span>
    <span className="facetime" aria-hidden="true"><Video fill="white" /></span>
    <span className="notes" aria-hidden="true" />
    <span className="music" aria-hidden="true">♫</span>
    <span className="settings" aria-hidden="true"><Cog /></span>
    <i aria-hidden="true" />
    <span className="downloads" aria-hidden="true"><Folder fill="#62c4fa" color="#92defc" strokeWidth={1} /></span>
    <span className="trash" aria-hidden="true"><svg viewBox="0 0 48 48">
      <path d="M6 7L10 43Q24 49 38 43L42 7" fill="#e1e3eb" />
      <path d="M11 11L14 41M16 11L18 43M21 11L22 44M27 11L26 44M32 11L30 43M37 11L34 41" stroke="#c3c5d1" strokeWidth="2" />
      <ellipse cx="24" cy="7" rx="17" ry="4" stroke="white" strokeWidth="2.5" fill="#93929c" />
    </svg></span>
  </div>;
}

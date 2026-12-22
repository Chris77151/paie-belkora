import { useMemo } from "react";
import { useSession } from "@/lib/auth";

/**
 * Filigrane d'identification : chaque écran porte, en transparence, l'identifiant du
 * compte connecté et la date. Toute capture ou photocopie reste traçable (dissuasion
 * contre la fuite et le clonage). `pointer-events: none` : n'intercepte aucun clic.
 */
function patternUri(text: string): string {
  const safe = text.replace(/[<>&"']/g, "");
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='220'>` +
    `<text x='10' y='120' fill='#6b7280' font-family='IBM Plex Sans, Arial, sans-serif' ` +
    `font-size='11' font-weight='600' letter-spacing='0.5' transform='rotate(-22 180 110)'>${safe}</text>` +
    `</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

export default function Watermark() {
  const session = useSession();
  const stamp = useMemo(() => {
    if (!session) return "";
    const who = session.username || session.full_name || session.id;
    const now = new Date();
    const date = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;
    return `${who} · ${date} · Belkora Paie & RH`;
  }, [session]);

  if (!stamp) return null;

  return (
    <div
      aria-hidden="true"
      data-watermark="belkora"
      className="pointer-events-none fixed inset-0 z-[5] select-none opacity-[0.07] dark:opacity-[0.09]"
      style={{ backgroundImage: patternUri(stamp), backgroundRepeat: "repeat" }}
    />
  );
}

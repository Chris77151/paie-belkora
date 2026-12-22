import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyLangToDocument } from "./lib/i18n";
import { hydrateFromRemote } from "./data/store";
import { installProtection } from "./lib/protection";

// Applique la langue mémorisée (dir/lang) avant le premier rendu.
applyLangToDocument();

// Bouclier de surface : clic droit, sélection/copie, glisser-déposer et raccourcis DevTools.
installProtection(document);

// Persistance cloud : si Supabase est configuré, on hydrate l'état partagé (sans bloquer
// le rendu — l'app démarre sur le cache localStorage puis se met à jour).
void hydrateFromRemote();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

import type { ReactElement } from "react";
import { createHashRouter, Navigate, RouterProvider, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import { canAccess, useSession } from "./lib/auth";
import { useHydrated } from "./data/store";
import { isSupabaseConfigured } from "./lib/supabase";
import Dashboard from "./pages/Dashboard";
import Consolide from "./pages/Consolide";
import Employees from "./pages/Employees";
import NonDeclares from "./pages/NonDeclares";
import Documents from "./pages/Documents";
import DocumentsLog from "./pages/DocumentsLog";
import Register from "./pages/Register";
import Payroll from "./pages/Payroll";
import PayrollBook from "./pages/PayrollBook";
import Accounting from "./pages/Accounting";
import Declarations from "./pages/Declarations";
import Compliance from "./pages/Compliance";
import Accidents from "./pages/Accidents";
import Cndp from "./pages/Cndp";
import Leaves from "./pages/Leaves";
import Security from "./pages/Security";
import Audit from "./pages/Audit";
import Risks from "./pages/Risks";
import Itgc from "./pages/Itgc";
import Assistant from "./pages/Assistant";
import Settings from "./pages/Settings";
import Stability from "./pages/Stability";

/**
 * Garde de route : n'affiche `element` que si le rôle du compte connecté y a droit.
 * Sinon, redirige vers /dashboard (accessible à tous). Défense contre l'accès direct par URL —
 * la navigation masquée ne suffit pas, l'utilisateur peut taper l'adresse à la main.
 * La règle d'accès vit dans auth.ts (source unique, partagée avec la navigation).
 */
function Guard({ element }: { element: ReactElement }): ReactElement {
  const user = useSession();
  const { pathname } = useLocation();
  if (!user) return <Navigate to="/" replace />;
  if (!canAccess(user.role, pathname)) return <Navigate to="/dashboard" replace />;
  return element;
}

const g = (element: ReactElement) => <Guard element={element} />;

const router = createHashRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: "dashboard", element: g(<Dashboard />) },
      { path: "consolide", element: g(<Consolide />) },
      { path: "employees", element: g(<Employees />) },
      { path: "non-declares", element: g(<NonDeclares />) },
      { path: "documents", element: g(<Documents />) },
      { path: "documents-log", element: g(<DocumentsLog />) },
      { path: "registre", element: g(<Register />) },
      { path: "payroll", element: g(<Payroll />) },
      { path: "livre-paie", element: g(<PayrollBook />) },
      { path: "accounting", element: g(<Accounting />) },
      { path: "declarations", element: g(<Declarations />) },
      { path: "compliance", element: g(<Compliance />) },
      { path: "accidents", element: g(<Accidents />) },
      { path: "cndp", element: g(<Cndp />) },
      { path: "leaves", element: g(<Leaves />) },
      { path: "securite", element: g(<Security />) },
      { path: "audit", element: g(<Audit />) },
      { path: "risques", element: g(<Risks />) },
      { path: "itgc", element: g(<Itgc />) },
      { path: "assistant", element: g(<Assistant />) },
      { path: "stability", element: g(<Stability />) },
      { path: "settings", element: g(<Settings />) },
    ],
  },
]);

export default function App() {
  const user = useSession();
  const hydrated = useHydrated();
  // Avant toute connexion, on ATTEND l'hydratation depuis Supabase : sinon la liste des comptes
  // n'est que le cache local (un utilisateur créé sur un autre poste manquerait, et sa connexion
  // échouerait « identifiant inconnu »). Une session déjà ouverte, elle, entre directement.
  if (!user) {
    if (isSupabaseConfigured() && !hydrated) return <BootLoading />;
    return <Login />;
  }
  return <RouterProvider router={router} />;
}

/** Écran d'attente pendant la 1re synchronisation cloud (avant l'écran de connexion). */
function BootLoading() {
  return (
    <div className="min-h-screen grid place-items-center bg-background">
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
        <p className="text-sm">Synchronisation des comptes…</p>
      </div>
    </div>
  );
}

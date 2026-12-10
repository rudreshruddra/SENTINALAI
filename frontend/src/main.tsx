import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './index.css'
import { AppShell } from './components/AppShell'
import { getStoredUser, getToken } from './lib/api'
import { Admin } from './pages/Admin'
import { Assistant } from './pages/Assistant'
import { Auth } from './pages/Auth'
import { Contacts } from './pages/Contacts'
import { Dashboard } from './pages/Dashboard'
import { DeviceGuard } from './pages/DeviceGuard'
import { EvidenceMap } from './pages/EvidenceMap'
import { Landing } from './pages/Landing'
import { LiveProtection } from './pages/LiveProtection'
import { SafetyCenter } from './pages/SafetyCenter'
import { Settings } from './pages/Settings'
import { Threats } from './pages/Threats'
import { DecoyEnvironment } from './pages/v4/DecoyEnvironment'
import { EmergencyDefense } from './pages/v4/EmergencyDefense'
import { EvidenceVault } from './pages/v4/EvidenceVault'
import { GuardianNetwork } from './pages/v4/GuardianNetwork'
import { IncidentInvestigation } from './pages/v4/IncidentInvestigation'
import { OfflineIntelligence } from './pages/v4/OfflineIntelligence'
import { PrivacyIntelligence } from './pages/v4/PrivacyIntelligence'
import { SafetyJourney } from './pages/v4/SafetyJourney'
import { ThreatIntelligence } from './pages/v4/ThreatIntelligence'
import { TrustManagement } from './pages/v4/TrustManagement'

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

function Protected() {
  return getToken() ? <AppShell /> : <Navigate to="/login" replace />
}

function AdminOnly() {
  if (!getToken()) return <Navigate to="/login" replace />
  const user = getStoredUser()
  if (user && !user.is_admin) return <Navigate to="/app" replace />
  return <AppShell />
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Auth mode="login" />} />
          <Route path="/register" element={<Auth mode="register" />} />
          <Route path="/verify-email" element={<Auth mode="verify" />} />
          <Route path="/forgot-password" element={<Auth mode="forgot" />} />
          <Route path="/app" element={<Protected />}>
            <Route index element={<Dashboard />} />
            <Route path="guard" element={<DeviceGuard />} />
            <Route path="evidence" element={<EvidenceMap />} />
            <Route path="live" element={<LiveProtection />} />
            <Route path="safety" element={<SafetyCenter />} />
            <Route path="threats" element={<Threats />} />
            <Route path="contacts" element={<Contacts />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="settings" element={<Settings />} />
            <Route path="v4/threats" element={<ThreatIntelligence />} />
            <Route path="v4/investigations" element={<IncidentInvestigation />} />
            <Route path="v4/vault" element={<EvidenceVault />} />
            <Route path="v4/network" element={<GuardianNetwork />} />
            <Route path="v4/offline" element={<OfflineIntelligence />} />
            <Route path="v4/emergency" element={<EmergencyDefense />} />
            <Route path="v4/privacy" element={<PrivacyIntelligence />} />
            <Route path="v4/trust" element={<TrustManagement />} />
            <Route path="v4/decoy" element={<DecoyEnvironment />} />
            <Route path="v4/journey" element={<SafetyJourney />} />
          </Route>
          <Route path="/admin" element={<AdminOnly />}>
            <Route index element={<Admin />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
)

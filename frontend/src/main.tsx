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
import { UnknownPersons } from './pages/UnknownPersons'
import { Updates } from './pages/Updates'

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
      <BrowserRouter basename={import.meta.env.BASE_URL}>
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
            <Route path="folders" element={<UnknownPersons />} />
            <Route path="live" element={<LiveProtection />} />
            <Route path="safety" element={<SafetyCenter />} />
            <Route path="threats" element={<Threats />} />
            <Route path="contacts" element={<Contacts />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="updates" element={<Updates />} />
            <Route path="settings" element={<Settings />} />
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

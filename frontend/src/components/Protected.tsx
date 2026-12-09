import { Navigate } from 'react-router-dom'
import { AppShell } from './AppShell'

export function Protected() {
  return localStorage.getItem('sentinel_token') ? <AppShell/> : <Navigate to="/login" replace/>
}

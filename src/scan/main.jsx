import React from 'react'
import ReactDOM from 'react-dom/client'
import ScanTest from './ScanTest.jsx'
import ErrorBoundary from '../components/ErrorBoundary.jsx'
import '../styles.css'
import './scan.css'

// A separate page, not a route in the app: it shares the sign-in (same
// origin, same Supabase client) but none of the shelf's screens or writes.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary title="The scan test couldn’t start." detail="Your shelf is untouched. Reloading usually fixes it.">
      <ScanTest />
    </ErrorBoundary>
  </React.StrictMode>,
)

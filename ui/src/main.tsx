import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MammothWalletSlice } from './MammothWalletSlice'

const root = document.getElementById('root')
if (!root) throw new Error('Missing root')

createRoot(root).render(
  <StrictMode>
    <main className="page">
      <MammothWalletSlice apiBase={import.meta.env.VITE_API_BASE ?? ''} />
    </main>
  </StrictMode>,
)

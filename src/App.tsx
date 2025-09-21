import { Routes, Route } from 'react-router-dom'
import { Header } from '@/components/Header'
import { LineupPage } from '@/pages/LineupPage'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { NotificationCenter } from '@/components/NotificationCenter'

function App() {
  return (
    <div className="app">
      <ErrorBoundary>
        <Header />
        <main id="main">
          <Routes>
            <Route path="/" element={<LineupPage />} />
            <Route path="/lineup" element={<LineupPage />} />
          </Routes>
        </main>
        <NotificationCenter />
      </ErrorBoundary>
    </div>
  )
}

export default App

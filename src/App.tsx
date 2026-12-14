import { ForecastProvider } from './context/ForecastContext'
import { RouterProvider, useRouter } from './lib/router'
import Layout from './components/Layout'
import HomePage from './pages/HomePage'
import RegionsPage from './pages/RegionsPage'
import VerificationPage from './pages/VerificationPage'
import AboutPage from './pages/AboutPage'

function Routes() {
  const { path } = useRouter()
  switch (path) {
    case '/wilayah': return <RegionsPage />
    case '/verifikasi': return <VerificationPage />
    case '/tentang': return <AboutPage />
    default: return <HomePage />
  }
}

export default function App() {
  return (
    <RouterProvider>
      <ForecastProvider>
        <Layout>
          <Routes />
        </Layout>
      </ForecastProvider>
    </RouterProvider>
  )
}

import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom"
import { lazy, Suspense, useState, useEffect, useCallback, useRef } from "react"
import { useTranslation } from "react-i18next"
import { ThemeProvider } from "./context/ThemeContext"
import AuthGuard from "./components/AuthGuard"
import ServerBootOverlay from "./components/ServerBootOverlay"
import Onboarding from "./components/Onboarding"
import ErrorBoundary from "./components/ErrorBoundary"
import UpdateBanner from "./components/UpdateBanner"
import MobileTabsLayout from "./components/mobile/MobileTabsLayout"
import { platform } from "./services/platform"
import { RELAY_CONNECTION_STATE_EVENT, RELAY_UNREACHABLE_EVENT } from "./services/api"
import { e2eWorkerService } from "./services/e2eWorkerService"
import { initSecureStorage } from "./services/e2e"
import { setRecordNamespace } from "./services/secureStorage"
import { activeNamespace } from "./services/profiles"
import { useMobile } from "./hooks/useMobile"

import "./styles/mobile.css"

// Неймспейс ключей активного профиля — до любого обращения к
// secureStorage (модуль загружается раньше эффектов и роутов).
setRecordNamespace(activeNamespace())

const LoginPage = lazy(() => import("./pages/LoginPage"))
const ChatPage = lazy(() => import("./pages/ChatPage"))
const CallPage = lazy(() => import("./pages/CallPage"))
const SettingsPage = lazy(() => import("./pages/SettingsPage"))
const CallHistoryPage = lazy(() => import("./pages/CallHistoryPage"))
const BlockedUsersPage = lazy(() => import("./pages/BlockedUsersPage"))


// Чанки страниц грузим заранее, пока приложение простаивает: иначе первое
// открытие настроек ждёт загрузку и разбор ~200 КБ под полноэкранным спиннером.
// (В мобильной раскладке то же делает MobileTabsLayout.)
function preloadPages() {
  void import("./pages/SettingsPage")
  void import("./pages/CallHistoryPage")
  void import("./pages/BlockedUsersPage")
}

function PageLoader() {
  return (
    <div className="auth-loading">
      <div className="spinner" />
    </div>
  )
}

// Session died unrecoverably (refresh rejected/expired WS + REST):
// bounce to login regardless of which screen is mounted.
function AuthExpiredListener() {
  const navigate = useNavigate()
  useEffect(() => {
    const handler = () => navigate("/login", { replace: true })
    window.addEventListener("nurchat:auth-expired", handler)
    return () => window.removeEventListener("nurchat:auth-expired", handler)
  }, [navigate])
  return null
}

function App() {
  const { t } = useTranslation()
  const [serverReady, setServerReady] = useState(false)
  const { isMobile } = useMobile()
  const unreachableTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    platform.showMainWindow()
  }, [])

  const clearUnreachableTimer = useCallback(() => {
    if (unreachableTimerRef.current) {
      clearTimeout(unreachableTimerRef.current)
      unreachableTimerRef.current = null
    }
  }, [])

  // Связь с релеем пропала: не вылетаем из чата мгновенно. Баннер
  // «Соединение…» показывается в UI сразу, оверлей переподключения —
  // только после 30с безуспешных запросов.
  useEffect(() => {
    const handler = (e: CustomEvent<{ connected: boolean }>) => {
      const { connected } = e.detail
      if (connected) {
        clearUnreachableTimer()
        setServerReady(true)
      } else {
        unreachableTimerRef.current = setTimeout(() => {
          unreachableTimerRef.current = null
          setServerReady(false)
        }, 30000)
      }
    }
    window.addEventListener(RELAY_CONNECTION_STATE_EVENT, handler)
    return () => {
      window.removeEventListener(RELAY_CONNECTION_STATE_EVENT, handler)
      clearUnreachableTimer()
    }
  }, [clearUnreachableTimer])

  // Резервный сигнал (api.ts диспATCHит после 30с без ответов) — оверлей сразу.
  useEffect(() => {
    const handler = () => setServerReady(false)
    window.addEventListener(RELAY_UNREACHABLE_EVENT, handler)
    return () => window.removeEventListener(RELAY_UNREACHABLE_EVENT, handler)
  }, [])

  // Мобильная раскладка предзагружает вкладки сама (MobileTabsLayout).
  useEffect(() => {
    if (isMobile || !serverReady) return
    const idle = window.requestIdleCallback
    if (idle) { const id = idle(preloadPages); return () => window.cancelIdleCallback(id) }
    const id = window.setTimeout(preloadPages, 500)
    return () => window.clearTimeout(id)
  }, [isMobile, serverReady])

  useEffect(() => {
    const initWorker = async () => {
      try {
        const usingWorker = await e2eWorkerService.init()
        console.log('[App] E2E Worker initialized:', usingWorker ? 'using worker' : 'using main thread fallback')
      } catch (error) {
        console.error('[App] Failed to initialize E2E Worker:', error)
      }
    }

    initSecureStorage().then((result) => {
      if (result.migrated) {
        console.log('[App] Secure storage migration complete')
      }
    }).catch((err) => {
      console.error('[App] Failed to init secure storage:', err)
    })

    initWorker()

    return () => {
      e2eWorkerService.terminate()
    }
  }, [])

  return (
    <ThemeProvider>
      <ErrorBoundary>
        <a href="#main-content" className="skip-link">{t("common.skipToContent")}</a>
        <Onboarding />
        <UpdateBanner />
        {!serverReady && <ServerBootOverlay onReady={() => setServerReady(true)} />}
        <BrowserRouter>
        <AuthExpiredListener />
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            
            {isMobile ? (
              <>
                {/* Один смонтированный BottomTabs на все экраны с нижней навигацией —
                    см. MobileTabsLayout. Звонок — экран без неё, остаётся вне layout'а. */}
                <Route element={<MobileTabsLayout />}>
                  <Route path="/chat" element={<AuthGuard><ChatPage /></AuthGuard>} />
                  <Route path="/chat/:chatId" element={<AuthGuard><ChatPage /></AuthGuard>} />
                  <Route path="/calls" element={<AuthGuard><CallHistoryPage /></AuthGuard>} />
                  <Route path="/contacts" element={<AuthGuard><ChatPage /></AuthGuard>} />
                  <Route path="/settings" element={<AuthGuard><SettingsPage /></AuthGuard>} />
                  <Route path="/blocked" element={<AuthGuard><BlockedUsersPage /></AuthGuard>} />
                </Route>
                <Route path="/call/:userId/:type" element={<AuthGuard><CallPage /></AuthGuard>} />
                <Route path="/profile" element={<Navigate to="/settings" replace />} />
              </>
            ) : (
              <>
                <Route path="/chat" element={<AuthGuard><ChatPage /></AuthGuard>} />
                <Route path="/call/:userId/:type" element={<AuthGuard><CallPage /></AuthGuard>} />
                <Route path="/settings" element={<AuthGuard><SettingsPage /></AuthGuard>} />
                <Route path="/profile" element={<Navigate to="/settings" replace />} />
                <Route path="/calls" element={<AuthGuard><CallHistoryPage /></AuthGuard>} />
                <Route path="/blocked" element={<AuthGuard><BlockedUsersPage /></AuthGuard>} />
              </>
            )}
            
            <Route path="*" element={<Navigate to="/chat" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
      </ErrorBoundary>
    </ThemeProvider>
  )
}

export default App

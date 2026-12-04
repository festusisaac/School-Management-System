import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useSystem } from '../../context/SystemContext'
import api from '../../services/api'
import {
  School,
  Eye,
  EyeOff,
  User,
  Lock,
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  Loader2,
} from 'lucide-react'
import { useAuthStore } from '../../stores/authStore'
import loginHero from '../../assets/login/login-hero.jpg'

// Founder's words, already used on the school's public "Heritage" section.
const QUOTE = {
  text: 'We have more to do with the people than with the walls, of this be always mindful.',
  author: 'St. Katharina Kasper',
  role: 'Foundress, Poor Handmaids of Jesus Christ',
}
const MISSION_LINE = 'Quality, value-based education for every child — no child left behind.'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { settings, getFullUrl } = useSystem()
  const { setToken, setRefreshToken, setUser } = useAuthStore()
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({})
  const [showPassword, setShowPassword] = useState(false)
  const [capsLockOn, setCapsLockOn] = useState(false)

  const schoolName = settings.schoolName || 'School Management System'
  const motto = settings.schoolMotto
  const contactLine = [settings.schoolPhone, settings.schoolEmail].filter(Boolean).join(' · ')

  useEffect(() => {
    const query = new URLSearchParams(location.search)
    const reason = query.get('reason')

    if (reason === 'timeout') {
      setError('Your session timed out due to inactivity. Please log in again.')
      return
    }

    if (reason === 'expired') {
      setError('Your session has expired. Please log in again.')
      return
    }
  }, [location.search])

  const validateForm = () => {
    const errors: { [key: string]: string } = {}

    if (!formData.email) {
      errors.email = 'Email or ID is required'
    }

    if (!formData.password) {
      errors.password = 'Password is required'
    }

    setValidationErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
    if (validationErrors[name]) {
      setValidationErrors(prev => ({ ...prev, [name]: '' }))
    }
    if (error) setError('')
  }

  const handlePasswordKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState?.('CapsLock') ?? false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!validateForm()) {
      return
    }

    setLoading(true)

    try {
      const response = await api.post<{ access_token: string; refresh_token: string; user: any }>('/auth/login', formData)

      setToken(response.access_token)
      setRefreshToken(response.refresh_token)
      setUser(response.user)

      if (response.user.mustChangePassword) {
        navigate('/change-password', { state: { email: formData.email } })
      } else {
        navigate('/dashboard')
      }
    } catch (err: any) {
      const errorMsg = err.response?.data?.message || err.response?.data?.error || err.message || 'Login failed. Please try again.'
      setError(Array.isArray(errorMsg) ? errorMsg.join(', ') : errorMsg)
    } finally {
      setLoading(false)
    }
  }

  const logo = settings.primaryLogo ? (
    <img
      src={getFullUrl(settings.primaryLogo)}
      alt={`${schoolName} logo`}
      className="h-full w-full object-contain"
    />
  ) : (
    <School className="h-1/2 w-1/2 text-white dark:text-white" />
  )

  const inputBase =
    'w-full rounded-xl border bg-white py-3 pl-11 text-[15px] text-slate-900 outline-none transition placeholder:text-slate-400 focus:ring-4 dark:bg-white dark:text-slate-900 dark:placeholder:text-slate-400'

  return (
    <div className="flex min-h-[100dvh] w-full bg-slate-50">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden w-[48%] max-w-[720px] flex-col justify-between overflow-hidden bg-slate-950 p-10 text-white lg:flex xl:p-14">
        <img
          src={loginHero}
          alt="Pupils in graduation gowns with their teachers"
          className="absolute inset-0 h-full w-full object-cover object-[center_40%]"
        />
        {/* Cinematic overlays: dark top/bottom for legibility, subtle brand tint */}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/5 via-40% to-black/95" />
        <div aria-hidden className="absolute inset-0 bg-primary-950/20 mix-blend-multiply" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-white/10 p-1.5 ring-1 ring-white/25 backdrop-blur-sm">
            {logo}
          </div>
          <div>
            <p className="text-sm font-semibold tracking-wide text-white">{schoolName}</p>
            {motto && <p className="text-xs text-white/70">{motto}</p>}
          </div>
        </div>

        <div className="relative">
        <figure className="max-w-xl">
          <span aria-hidden className="block font-serif text-7xl leading-none text-primary-300/80">“</span>
          <blockquote className="-mt-4 font-serif text-3xl italic leading-snug text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)] xl:text-4xl">
            {QUOTE.text}
          </blockquote>
          <figcaption className="mt-6 flex items-center gap-3">
            <span aria-hidden className="h-px w-10 bg-primary-300" />
            <span>
              <span className="block text-sm font-semibold text-white">{QUOTE.author}</span>
              <span className="block text-xs text-white/70">{QUOTE.role}</span>
            </span>
          </figcaption>
          <p className="mt-8 max-w-md border-l-2 border-primary-400/70 pl-4 text-sm leading-relaxed text-white/80">
            {MISSION_LINE}
          </p>
        </figure>

        <p className="mt-10 text-xs text-white/60">
          © {new Date().getFullYear()} {schoolName}
          {settings.schoolAddress ? ` · ${settings.schoolAddress}` : ''}
        </p>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Mobile / tablet photo header */}
        <div className="relative flex min-h-[320px] flex-col justify-between overflow-hidden bg-slate-950 px-5 pb-16 pt-5 text-white sm:min-h-[440px] sm:px-8 lg:hidden">
          <img
            src={loginHero}
            alt="Pupils in graduation gowns with their teachers"
            className="absolute inset-0 h-full w-full object-cover object-[center_68%] sm:object-[center_22%]"
          />
          <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/15 to-black/90 sm:via-black/5 sm:to-black/95" />

          <div className="relative flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/10 p-1 ring-1 ring-white/25 backdrop-blur-sm">
                {logo}
              </div>
              <p className="truncate text-sm font-bold leading-tight">{schoolName}</p>
            </div>
            <Link
              to="/"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/30 px-3 py-1.5 text-xs font-medium text-white/90 ring-1 ring-white/20 backdrop-blur-sm hover:bg-black/40"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-white/90 dark:text-white/90" /> Website
            </Link>
          </div>

          <figure className="relative mt-10 max-w-lg">
            <blockquote className="font-serif text-lg italic leading-snug text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)] sm:text-2xl">
              “{QUOTE.text}”
            </blockquote>
            <figcaption className="mt-3 text-xs font-medium text-white/80 sm:text-sm">— {QUOTE.author}</figcaption>
          </figure>
        </div>

        <div className="relative z-10 -mt-10 flex flex-1 items-start justify-center px-4 pb-10 lg:mt-0 lg:items-center lg:px-10">
          <div className="w-full max-w-[420px] rounded-2xl bg-white p-6 shadow-xl shadow-slate-900/5 ring-1 ring-slate-200/70 sm:p-8 lg:bg-transparent lg:p-0 lg:shadow-none lg:ring-0">
            <div className="mb-6 hidden lg:flex lg:justify-end">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-primary-700"
              >
                <ArrowLeft className="h-4 w-4 text-current dark:text-current" /> Back to website
              </Link>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Sign in</h1>
            <p className="mt-2 text-sm text-slate-500 sm:text-base">
              Welcome back. Enter your details to continue.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-6 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
              <div>
                <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Email, admission number or staff ID
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    id="email"
                    name="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoFocus
                    value={formData.email}
                    onChange={handleChange}
                    aria-invalid={Boolean(validationErrors.email)}
                    aria-describedby={validationErrors.email ? 'email-error' : undefined}
                    className={`${inputBase} pr-4 ${validationErrors.email
                      ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
                      : 'border-slate-300 focus:border-primary-500 focus:ring-primary-100'
                      }`}
                    placeholder="Enter your email or ID"
                  />
                </div>
                {validationErrors.email && (
                  <p id="email-error" className="mt-1.5 text-sm text-red-600">{validationErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    id="password"
                    name="password"
                    autoComplete="current-password"
                    value={formData.password}
                    onChange={handleChange}
                    onKeyUp={handlePasswordKey}
                    onKeyDown={handlePasswordKey}
                    onBlur={() => setCapsLockOn(false)}
                    aria-invalid={Boolean(validationErrors.password)}
                    aria-describedby={validationErrors.password ? 'password-error' : undefined}
                    className={`${inputBase} pr-12 ${validationErrors.password
                      ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
                      : 'border-slate-300 focus:border-primary-500 focus:ring-primary-100'
                      }`}
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-slate-400 transition hover:text-slate-600 focus:outline-none focus-visible:text-primary-600"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {validationErrors.password && (
                  <p id="password-error" className="mt-1.5 text-sm text-red-600">{validationErrors.password}</p>
                )}
                {capsLockOn && !validationErrors.password && (
                  <p className="mt-1.5 text-sm text-amber-600">Caps Lock is on</p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="group flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 py-3 text-[15px] font-semibold text-white shadow-lg shadow-primary-600/25 transition hover:bg-primary-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin text-white dark:text-white" /> Signing in…
                  </>
                ) : (
                  <>
                    Sign in
                    <ArrowRight className="h-4 w-4 text-white transition-transform group-hover:translate-x-0.5 dark:text-white" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-8 rounded-xl bg-slate-100/80 p-4 text-sm text-slate-600">
              <p className="font-medium text-slate-700">Forgot your password or can't sign in?</p>
              <p className="mt-1">
                Please contact the school office{contactLine ? <> on <span className="font-medium text-slate-800">{contactLine}</span></> : ''}.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { API } from 'stoat-api'
import { Client, ConnectionState } from '../stoat'
import { deviceName } from './native'
import { channelMutedOnly, isMuted, mentionSuppressed, resetNotifyPrefs } from './notifyPrefs'
import { resetMentionReasons } from './mentionCount'
import { resetOrdering } from './ordering'
import { apiUrl, getInstance, getSession, setInstance, setSession, type StoredSession } from './session'

/*
  登录状态机：
    boot ──有保存的会话──▶ connecting ──Ready──▶ ready
      │                         │
      └──没有──▶ login ◀──会话失效 / 退出登录──┘
  登录成功但账号还没起用户名（新注册）时进 onboard，填完再连。
*/

export type Phase = 'boot' | 'login' | 'onboard' | 'connecting' | 'ready'

/** 登录第一步可能要两步验证 */
export type MfaChallenge = { ticket: string; methods: ('Password' | 'Recovery' | 'Totp')[] }
export type MfaAnswer = { totp_code: string } | { recovery_code: string } | { password: string }

type Ctx = {
  phase: Phase
  instance: string
  client: Client | null
  /** 连接断开后自动重连中 */
  reconnecting: boolean
  error: string | null
  changeInstance: (v: string) => void
  login: (email: string, password: string) => Promise<MfaChallenge | null>
  answerMfa: (c: MfaChallenge, a: MfaAnswer) => Promise<void>
  completeOnboarding: (username: string) => Promise<void>
  logout: () => Promise<void>
}

const ClientContext = createContext<Ctx | null>(null)

export function useClient() {
  const c = useContext(ClientContext)
  if (!c) throw new Error('useClient 必须在 <ClientProvider> 里用')
  return c
}

/** 服务器返回的错误 → 中文提示 */
export function errorText(e: unknown): string {
  // stoat-api 出错时直接 throw 响应正文的字符串（还没 JSON.parse），先解开
  if (typeof e === 'string') {
    try { e = JSON.parse(e) } catch { /* 不是 JSON 就按普通错误处理 */ }
  }
  const type = typeof e === 'object' && e && 'type' in e ? String((e as { type: unknown }).type) : ''
  const map: Record<string, string> = {
    InvalidCredentials: '邮箱或密码不对',
    InvalidToken: '验证码不对，再试一次',
    UnverifiedAccount: '这个账号还没验证邮箱，先去邮箱点验证链接',
    DisabledAccount: '这个账号已被停用',
    LockedOut: '尝试次数太多，账号暂时锁定了，过一会儿再试',
    InvalidSession: '登录已过期，请重新登录',
    RateLimited: '操作太频繁，稍等一下',
    UsernameTaken: '这个用户名已经有人用了',
    InvalidUsername: '用户名只能用字母、数字、下划线、点和横线',
    MissingHeaders: '服务器拒绝了请求（缺少认证）',
    NotFound: '找不到，检查一下用户名和编号',
    AlreadyFriends: '你们已经是好友了',
    AlreadySentRequest: '已经发过请求了，等对方接受',
    Blocked: '你屏蔽了对方，先解除屏蔽',
    BlockedByOther: '对方不接受你的请求',
    TooManyPendingFriendRequests: '待处理的好友请求太多了',
    NoEffect: '没有变化',
    InvalidOperation: '不能这样做',
    FailedValidation: '格式不对，检查一下填的内容',
    ReachedMaximumBots: '机器人数量到上限了',
    MissingPermission: '你没有这个权限',
    AlreadyInServer: '已经在这个服务器里了',
    BotIsPrivate: '这个机器人是私有的，只有主人能加',
    NotPrivileged: '要全站管理员账号才能做',
    InvalidProperty: '填的内容格式不对',
    MissingInvite: '这个服务器要邀请码才能注册',
    InvalidInvite: '邀请码不对，或者已经用掉了',
    EmailInUse: '这个邮箱已经注册过了，直接登录或者找回密码',
    CompromisedPassword: '这个密码太常见了，换一个',
    ShortPassword: '密码太短了，至少 8 位',
    IncorrectData: '填的内容不对，检查一下',
    Blacklisted: '这个邮箱不能用来注册',
    CaptchaFailed: '人机验证没通过',
    CaptchaRequired: '这个服务器注册要人机验证，请用网页版注册',
  }
  if (map[type]) return map[type]
  // 限流时服务器返回的是 { retry_after: 毫秒 }，没有 type
  if (typeof e === 'object' && e && 'retry_after' in e) return map.RateLimited
  if (e instanceof TypeError) return '连不上服务器，检查一下网络或服务器地址'
  if (type) return `出错了：${type}`
  return '出错了，请再试一次'
}

/** 每个客户端的「网络恢复时重连」监听，退出登录时拿掉 */
const unwake = new WeakMap<Client, () => void>()

export function ClientProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('boot')
  const [instance, setInst] = useState(getInstance)
  const [client, setClient] = useState<Client | null>(null)
  const [reconnecting, setReconnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef<StoredSession | null>(null)

  const dispose = useCallback((c: Client | null) => {
    if (!c) return
    unwake.get(c)?.()
    c.options.autoReconnect = false
    c.removeAllListeners()
    c.events.disconnect()
  }, [])

  const connect = useCallback(async (session: StoredSession, inst: string) => {
    setPhase('connecting')
    setError(null)
    // 重连间隔：SDK 默认是 2^n - 1 秒一直翻倍（断网十次以后要等十几分钟），这里封顶 15 秒
    const c = new Client({ baseURL: apiUrl(inst), autoReconnect: true, syncUnreads: true, heartbeatInterval: 15, channelIsMuted: isMuted, channelExclusiveMuted: (ch) => channelMutedOnly(ch.id), mentionSuppressed,
      retryDelayFunction: (n) => Math.min(15, 2 ** n - 1) * (0.8 + Math.random() * 0.4) })
    c.useExistingSession(session)
    // 心跳 15 秒一次，顺便给右上角的延迟用；连上就先测一次，不用等 15 秒
    c.on('ready', () => { setReconnecting(false); setPhase('ready'); try { c.events.send({ type: 'Ping', data: Date.now() }) } catch { /* 刚好断了 */ } })
    c.on('connected', () => setReconnecting(false))
    c.on('disconnected', () => setReconnecting(true))
    c.on('logout', () => { unwake.get(c)?.(); resetNotifyPrefs(); resetMentionReasons(); resetOrdering(); setSession(null); setClient(null); setPhase('login') })
    c.on('error', (e) => {
      const type = typeof e === 'object' && e && 'type' in e ? (e as { type: string }).type : ''
      if (type === 'InvalidSession') {
        dispose(c)
        setSession(null)
        setClient(null)
        setError(errorText(e))
        setPhase('login')
      }
    })
    setClient(c)
    // 先拿服务器配置再连。开机自启时网络常常还没好，拿不到就一直重试（3、6、12…最多 30 秒一次）
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let starting = false
    const start = async () => {
      clearTimeout(timer)
      if (!c.options.autoReconnect || starting) return
      starting = true
      try {
        await c.initConfig()
        setError(null)
        c.connect()
      } catch (e) {
        // 服务器暂时连不上：保留会话，界面上显示重连
        setError(errorText(e))
        setReconnecting(true)
        timer = setTimeout(start, Math.min(30, 3 * 2 ** tries++) * 1000)
      } finally {
        starting = false
      }
    }
    // 网络恢复、电脑睡醒、窗口回到前台时，断着的话马上重连，不等退避计时。
    // 冷启动还没拿到服务器配置时，WebSocket 一次都没建过（状态是 Idle 不是 Disconnected），也要马上再拿一次配置
    const wake = () => {
      if (!c.options.autoReconnect) return
      if (!c.configuration) { tries = 0; void start(); return }
      if (c.events.state() === ConnectionState.Disconnected) c.connect()
    }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    window.addEventListener('online', wake)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', onVisible)
    unwake.set(c, () => {
      clearTimeout(timer)
      window.removeEventListener('online', wake)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', onVisible)
    })
    await start()
  }, [dispose])

  // 启动：有保存的会话就直接连
  useEffect(() => {
    // 开发模式下 StrictMode 会把 effect 跑两遍，不拦的话会建两个连接
    let gone = false
    getSession().then((s) => {
      if (gone) return
      if (s) connect(s, getInstance())
      else setPhase('login')
    })
    return () => { gone = true }
  }, [connect])

  const finish = useCallback(async (s: StoredSession) => {
    setSession(s)
    // 新账号还没起用户名，要先 onboard
    const api = new API({ baseURL: apiUrl(instance), authentication: { revolt: s.token } })
    const hello = await api.get('/onboard/hello').catch(() => ({ onboarding: false }))
    if (hello.onboarding) {
      pending.current = s
      setPhase('onboard')
      return
    }
    await connect(s, instance)
  }, [connect, instance])

  const handleLogin = useCallback(async (res: unknown): Promise<MfaChallenge | null> => {
    const r = res as { result: string; ticket?: string; allowed_methods?: MfaChallenge['methods']; _id?: string; token?: string; user_id?: string }
    if (r.result === 'MFA') return { ticket: r.ticket!, methods: r.allowed_methods ?? ['Totp'] }
    if (r.result === 'Disabled') throw { type: 'DisabledAccount' }
    await finish({ _id: r._id!, token: r.token!, user_id: r.user_id! })
    return null
  }, [finish])

  const value: Ctx = {
    phase, instance, client, reconnecting, error,
    changeInstance: (v) => { setInstance(v); setInst(v) },
    login: async (email, password) => {
      setError(null)
      const api = new API({ baseURL: apiUrl(instance) })
      const res = await api.post('/auth/session/login', { email, password, friendly_name: deviceName() })
      return handleLogin(res)
    },
    answerMfa: async (c, a) => {
      const api = new API({ baseURL: apiUrl(instance) })
      const res = await api.post('/auth/session/login', { mfa_ticket: c.ticket, mfa_response: a, friendly_name: deviceName() })
      const again = await handleLogin(res)
      if (again) throw { type: 'InvalidToken' }
    },
    completeOnboarding: async (username) => {
      const s = pending.current
      if (!s) return
      const api = new API({ baseURL: apiUrl(instance), authentication: { revolt: s.token } })
      await api.post('/onboard/complete', { username })
      pending.current = null
      await connect(s, instance)
    },
    logout: async () => {
      const c = client
      setClient(null)
      setSession(null)
      setPhase('login')
      if (c) {
        c.options.autoReconnect = false
        unwake.get(c)?.()
        await c.logout().catch(() => {})
      }
    },
  }

  return <ClientContext.Provider value={value}>{children}</ClientContext.Provider>
}

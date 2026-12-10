import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { API } from 'stoat-api'
import { Client, ConnectionState } from '../stoat'
import { deviceName, isWeb } from './native'
import { channelMutedOnly, isMuted, mentionSuppressed, resetNotifyPrefs } from './notifyPrefs'
import { resetMentionReasons } from './mentionCount'
import { resetOrdering } from './ordering'
import { resetOnboarded } from './onboarded'
import { resetMemberRoles } from './memberRoles'
import { expireBeforeConnect, resetPresenceExpiry } from './presence'
import { resetOutbox } from '../screens/chat/outbox'
import { resetEphemeral, watchEphemeral } from './ephemeral'
import { resetBotComponents, watchBotComponents } from './botComponents'
import { ensureRoute } from './relay'
import { apiUrl, DEFAULT_INSTANCE, getInstance, getSession, setInstance, setSession, storedInstance, type StoredSession } from './session'

/*
  登录状态机：
    boot ──有保存的会话──▶ connecting ──Ready──▶ ready
      │                         │
      └──没有──▶ login ◀──会话失效 / 退出登录──┘
  登录成功但账号还没起用户名（新注册）时进 onboard，填完再连。
*/

export type Phase = 'boot' | 'login' | 'onboard' | 'connecting' | 'ready'

/** 登录第一步可能要两步验证 */
export type MfaChallenge = { ticket: string; methods: ('Password' | 'Recovery' | 'Totp')[]; /** 哪个服务器发的票据，只能答给它 */ instance: string }
export type MfaAnswer = { totp_code: string } | { recovery_code: string } | { password: string }

type Ctx = {
  phase: Phase
  instance: string
  client: Client | null
  /** 连接断开后自动重连中 */
  reconnecting: boolean
  error: string | null
  changeInstance: (v: string) => void
  abandon: () => Promise<void>
  login: (email: string, password: string) => Promise<MfaChallenge | null>
  answerMfa: (c: MfaChallenge, a: MfaAnswer) => Promise<void>
  /** 用服务器发的已授权票据直接登录（注册验证码验证成功后返回的那张） */
  loginWithTicket: (ticket: string) => Promise<MfaChallenge | null>
  completeOnboarding: (username: string) => Promise<void>
  logout: () => Promise<void>
}

const ClientContext = createContext<Ctx | null>(null)

/** 退出登录时主界面还要播一下淡出动画，那段时间里给它的还是退出前的那个 client，不会读到 null 崩掉 */
export function KeepClient({ children }: { children: ReactNode }) {
  const ctx = useContext(ClientContext)!
  const last = useRef(ctx)
  if (ctx.client) last.current = ctx
  return <ClientContext.Provider value={ctx.client ? ctx : last.current}>{children}</ClientContext.Provider>
}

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
    InvalidVerificationCode: '验证码已经作废或过期了，点「重新发送」拿个新的',
    UnverifiedAccount: '这个账号还没验证邮箱，先去验证一下',
    DisabledAccount: '这个账号已被停用',
    LockedOut: '尝试次数太多，账号暂时锁定了，过一会儿再试',
    InvalidSession: '登录已过期，请重新登录',
    InstanceChanged: '服务器换了，请重新登录',
    NoServer: '先填服务器地址',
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
    RoleNotSelfAssignable: '这个身份组不能自己领取',
    SelfRolesUnsupported: '服务器版本太旧，不支持新成员引导和自领身份组',
    PostNeedsNewerServer: '服务器版本太旧，暂时发不了帖子，过会儿再试',
    SelfAssignableRoleTooPowerful: '可自领的身份组只能开基础权限，先关掉管理类的权限',
    InvalidRole: '身份组不存在，可能刚被删掉了',
    FailedValidation: '格式不对，检查一下填的内容',
    ReachedMaximumBots: '机器人数量到上限了',
    MissingPermission: '你没有这个权限',
    CannotGiveMissingPermissions: '不能给出你自己没有的权限',
    CannotRemoveOwnChannelView: '这样改完你自己就看不到这个频道了',
    NotElevated: '排名不够：对方或这个身份组排得不比你低，你改不了',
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
  // 换服务器时加一：还在路上的登录请求回来时发现过期了，就不要它的结果
  const gen = useRef(0)

  /** 退出登录、会话失效时清掉跟账号有关的本地状态 */
  const teardown = useCallback(() => {
    resetNotifyPrefs(); resetMentionReasons(); resetOrdering(); resetOnboarded(); resetOutbox(); resetMemberRoles(); resetPresenceExpiry(); resetEphemeral(); resetBotComponents()
    pending.current = null
    // 还在等的启动检查、登录结果都作废
    gen.current++
  }, [])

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
    // 默认服务器先判断直连还是走国内中转（启动时已经判断过的话直接用结果）
    await ensureRoute(inst)
    // 重连间隔：SDK 默认是 2^n - 1 秒一直翻倍（断网十次以后要等十几分钟），这里封顶 15 秒
    const c = new Client({ baseURL: apiUrl(inst), autoReconnect: true, syncUnreads: true, heartbeatInterval: 15, channelIsMuted: isMuted, channelExclusiveMuted: (ch) => channelMutedOnly(ch.id), mentionSuppressed,
      retryDelayFunction: (n) => Math.min(15, 2 ** n - 1) * (0.8 + Math.random() * 0.4) })
    c.useExistingSession(session)
    // 机器人主动发来的「仅你可见」提醒，没运行过命令也要收
    watchEphemeral(c)
    watchBotComponents(c)
    // 心跳 15 秒一次，顺便给右上角的延迟用；连上就先测一次，不用等 15 秒
    c.on('ready', () => { setReconnecting(false); setPhase('ready'); try { c.events.send({ type: 'Ping', data: Date.now() }) } catch { /* 刚好断了 */ } })
    c.on('connected', () => setReconnecting(false))
    c.on('disconnected', () => setReconnecting(true))
    c.on('logout', () => { unwake.get(c)?.(); teardown(); setSession(null); setClient(null); setPhase('login') })
    c.on('error', (e) => {
      const type = typeof e === 'object' && e && 'type' in e ? (e as { type: string }).type : ''
      if (type === 'InvalidSession') {
        dispose(c)
        teardown()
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
    let expiryChecked = false
    const start = async () => {
      clearTimeout(timer)
      if (!c.options.autoReconnect || starting) return
      starting = true
      try {
        await c.initConfig()
        // 等配置的时候回了登录页、退出了或换了账号（这个客户端已经被丢掉）：不要再连
        if (!c.options.autoReconnect) return
        // 在线状态的持续时间在关着的时候到期了：连上之前先改回在线（只第一次连的时候，最多等 4 秒）
        if (!expiryChecked) { expiryChecked = true; await expireBeforeConnect(c).catch(() => {}) }
        if (!c.options.autoReconnect) return
        setError(null)
        c.connect()
      } catch (e) {
        if (!c.options.autoReconnect) return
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
  }, [dispose, teardown])

  /** 有了会话以后：账号还没起用户名（新注册、或者上次起名前就关了）先 onboard，不然直接连 */
  const resume = useCallback(async (s: StoredSession, inst: string, g = gen.current) => {
    // 服务器确认不用起名才进聊天。问不到（断网、服务器在重启）就停在「连接中」隔一会儿再问；
    // 期间退出登录或换了服务器（g 变了）就不问了，问到了也不用
    let hello: { onboarding: boolean } | null = null
    for (let tries = 0; !hello; tries++) {
      if (g !== gen.current) return
      // 走哪条线路（直连 / 国内中转）：上次两边都不通（开机网络还没好）时会重新判断，网络好了就能用上中转
      const routed = await ensureRoute(inst)
      if (g !== gen.current) return
      let status = 0
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(new Error('服务器没有回应')), 15_000)
      try {
        // 直连、中转刚才都不通：不用再去直连白等 15 秒，直接隔一会儿再判断
        if (!routed) throw new Error('连不上服务器')
        // 自己发请求：stoat-api 出错时只抛响应正文，看不到状态码。带着令牌，不跟随重定向（免得令牌被带去别的地方）
        const res = await fetch(`${apiUrl(inst)}/onboard/hello`, { headers: { 'X-Session-Token': s.token }, redirect: 'error', signal: abort.signal })
        status = res.status
        if (status === 401) throw new Error('401')
        const text = await res.text()
        if (!res.ok) throw text || `HTTP ${res.status}`
        hello = JSON.parse(text) as { onboarding: boolean }
      } catch (e) {
        if (g !== gen.current) return
        // 会话本身不认了（401，或者服务器明说会话无效）：回登录页，不再重试
        let type: string | undefined
        try { type = (JSON.parse(String(e)) as { type?: string }).type } catch { /* 不是 JSON */ }
        if (status === 401 || type === 'InvalidSession' || type === 'NotAuthenticated') { teardown(); await setSession(null); setError('登录已失效，请重新登录'); setPhase('login'); return }
        setPhase('connecting')
        setError(errorText(e))
        setReconnecting(true)
        await new Promise((r) => setTimeout(r, Math.min(30, 2 * 2 ** tries) * 1000))
      } finally {
        clearTimeout(timer)
      }
    }
    if (g !== gen.current) return
    setReconnecting(false)
    setError(null)
    if (hello.onboarding) {
      pending.current = s
      setPhase('onboard')
      return
    }
    await connect(s, inst)
  }, [connect, teardown])

  // 启动：有保存的会话就连它所属的那个服务器
  useEffect(() => {
    // 开发模式下 StrictMode 会把 effect 跑两遍，不拦的话会建两个连接
    let gone = false
    // 登录页、连接都要先知道走哪条线路：直连 2 秒没回应或太慢就试国内中转（lib/relay.ts）
    Promise.all([getSession(), ensureRoute(getInstance())]).then(([s]) => {
      if (gone) return
      if (!s) { setPhase('login'); return }
      // 以前的版本存的会话没记服务器。本机记着的地址在登录页可以随手改（选了别的服务器、没登录就退出），
      // 不能拿它当会话的来源。只有它和构建自带的默认服务器一致（或者没记过）时，才认定会话是默认服务器发的；
      // 否则不知道令牌来自哪里，直接删掉、重新登录，不拿去任何服务器试
      const stored = storedInstance()
      const inst = s.instance ?? (DEFAULT_INSTANCE && (stored === null || stored === DEFAULT_INSTANCE) ? DEFAULT_INSTANCE : null)
      // 网页端只认当前域名发的会话（同一个浏览器里不会有别的，防万一）
      if (!inst || (isWeb && inst !== DEFAULT_INSTANCE)) { void setSession(null).finally(() => setPhase('login')); return }
      if (!s.instance) void setSession({ ...s, instance: inst })
      if (inst !== getInstance()) { setInstance(inst); setInst(inst) }
      void resume(s, inst)
    })
    return () => { gone = true }
  }, [resume])

  const finish = useCallback(async (s: StoredSession, inst: string, g: number) => {
    const bound = { ...s, instance: inst }
    await setSession(bound)
    // 存会话的时候换了服务器：这个会话记着自己的服务器，存着没关系，但不要连
    if (g !== gen.current) throw { type: 'InstanceChanged' }
    await resume(bound, inst, g)
  }, [resume])

  /** 登录请求回来了。期间换过服务器就不要这个结果（不保存、不连） */
  const handleLogin = useCallback(async (res: unknown, inst: string, g: number): Promise<MfaChallenge | null> => {
    if (g !== gen.current) throw { type: 'InstanceChanged' }
    const r = res as { result: string; ticket?: string; allowed_methods?: MfaChallenge['methods']; _id?: string; token?: string; user_id?: string }
    if (r.result === 'MFA') return { ticket: r.ticket!, methods: r.allowed_methods ?? ['Totp'], instance: inst }
    if (r.result === 'Disabled') throw { type: 'DisabledAccount' }
    await finish({ _id: r._id!, token: r.token!, user_id: r.user_id! }, inst, g)
    return null
  }, [finish])

  const value: Ctx = {
    phase, instance, client, reconnecting, error,
    changeInstance: (v) => { gen.current++; pending.current = null; setInstance(v); setInst(v) },
    // 「正在连接」一直连不上时回登录页：不再等这个会话，换个账号或服务器重新登
    abandon: async () => {
      gen.current++
      pending.current = null
      teardown()
      dispose(client)
      setClient(null)
      setReconnecting(false)
      setError(null)
      await setSession(null)
      setPhase('login')
    },
    login: async (email, password) => {
      setError(null)
      const inst = instance
      if (!inst) throw { type: 'NoServer' }
      const g = gen.current
      const api = new API({ baseURL: apiUrl(inst) })
      const res = await api.post('/auth/session/login', { email, password, friendly_name: deviceName() })
      return handleLogin(res, inst, g)
    },
    loginWithTicket: async (ticket) => {
      setError(null)
      const inst = instance
      if (!inst) throw { type: 'NoServer' }
      const g = gen.current
      const api = new API({ baseURL: apiUrl(inst) })
      const res = await api.post('/auth/session/login', { mfa_ticket: ticket, friendly_name: deviceName() })
      return handleLogin(res, inst, g)
    },
    answerMfa: async (c, a) => {
      // 两步验证的票据和验证码只发给出票的那个服务器
      if (c.instance !== instance) throw { type: 'InstanceChanged' }
      const g = gen.current
      const api = new API({ baseURL: apiUrl(c.instance) })
      const res = await api.post('/auth/session/login', { mfa_ticket: c.ticket, mfa_response: a, friendly_name: deviceName() })
      const again = await handleLogin(res, c.instance, g)
      if (again) throw { type: 'InvalidToken' }
    },
    completeOnboarding: async (username) => {
      const s = pending.current
      if (!s) return
      const inst = s.instance ?? instance
      const api = new API({ baseURL: apiUrl(inst), authentication: { rauth: s.token } })
      await api.post('/onboard/complete', { username })
      pending.current = null
      await connect(s, inst)
    },
    logout: async () => {
      const c = client
      teardown()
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

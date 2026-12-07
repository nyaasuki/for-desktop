//! 多窗口顺序切换（直播时选好几个窗口排好顺序，前面的关了换下一个、重新打开再切回来）的纯逻辑。
//! 不碰 Win32：窗口列表由调用方（transport.rs，用 sources.rs 枚举）喂进来，所以能在任何平台上单独测。
//!
//! 两部分：
//! - `Binder`：给每一项找它现在对应的窗口（exe 完整路径 + 窗口类名，标题只在同程序有好几个窗口时用来挑），
//!   算出每一项「开着没有、从什么时候开始开着」；
//! - `Chain`：按这些信息决定现在该共享哪一项（`Step`）。
//!
//! 规则（方案定稿，用户 12-07 23:46 选「按方案开工」）：
//! - 总是共享排得最靠前、开着、而且「站稳了」的那一项。站稳 = 开始共享时就开着，或者新出现后连续开满 COOLDOWN；
//! - 正在共享的关了：定格 GRACE 再换到下面排最前、站稳的那个；同一项（或更靠前的）马上又出现但还没站稳，就继续定格
//!   等它站稳，不绕到下面去（定格最长 GRACE + COOLDOWN）；
//! - 都关了：等待画面，WAIT_STOP 内有一项开了（并站稳）就继续，超时自动停止；
//! - 最小化、切到别的虚拟桌面不算关（调用方算它「开着」），藏到托盘（窗口不可见）算关。

use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

/// 正在共享的关了以后先定格这么久再换
pub const GRACE: Duration = Duration::from_secs(1);
/// 新出现的窗口要连续开着这么久才算站稳（才会切过去），免得来回闪
pub const COOLDOWN: Duration = Duration::from_secs(3);
/// 都关了以后等这么久，还没有一个开着就停止共享
pub const WAIT_STOP: Duration = Duration::from_secs(5 * 60);
/// 最多排几个
pub const CHAIN_MAX: usize = 6;
/// 打不开（受保护的窗口、宽高比超出服务器范围）的项这么久以后再试
pub const RETRY: Duration = Duration::from_secs(10);
/// 认「关了以后新出现的窗口」时往前放宽这么久：游戏切全屏 / 无边框常常先建好新窗口再关旧的，
/// 新窗口比旧的关掉早出现一点点。只放宽这一点，不会去认开始共享以前就开着的其它窗口
pub const EARLY: Duration = Duration::from_secs(2);

/// 每一项现在的样子（Binder 算出来交给 Chain）
#[derive(Clone, Copy, Debug, Default)]
pub struct Slot {
    /// 有对应的窗口，而且可见（最小化也算）
    pub live: bool,
    /// 从什么时候开始连续开着
    pub since: Option<Instant>,
    /// 开始共享时就开着（而且之后没关过）：不用等 COOLDOWN
    pub settled_at_start: bool,
    /// 能共享（没在 RETRY 冷却里）
    pub usable: bool,
}

impl Slot {
    fn settled(&self, now: Instant) -> bool {
        self.live
            && self.usable
            && (self.settled_at_start || self.since.is_some_and(|t| now.saturating_duration_since(t) >= COOLDOWN))
    }

    fn pending(&self, now: Instant) -> bool {
        self.live && self.usable && !self.settled(now)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// 接着共享现在这个
    Keep,
    /// 现在这个关了：定格（不发新画面）
    Hold,
    /// 换成第几项（可以是现在这一项：它关了又开了，换成新窗口）。换成功后调 `switched`
    Switch(usize),
    /// 都关了：放等待画面
    Wait,
    /// 等太久了：停止共享
    Stop,
}

pub struct Chain {
    current: usize,
    /// 正在共享的那一项从什么时候起抓不到了；None = 正在抓
    lost_at: Option<Instant>,
    /// 从什么时候开始放等待画面
    waiting_since: Option<Instant>,
}

impl Chain {
    pub fn new(current: usize) -> Self {
        Self { current, lost_at: None, waiting_since: None }
    }

    pub fn current(&self) -> usize {
        self.current
    }

    /// 正在抓（没在定格、没在等）
    pub fn capturing(&self) -> bool {
        self.lost_at.is_none()
    }

    pub fn waiting(&self) -> bool {
        self.waiting_since.is_some()
    }

    /// 正在共享的那个抓不到了（窗口关了、藏起来了、抓取出错）
    pub fn lost(&mut self, now: Instant) {
        if self.lost_at.is_none() {
            self.lost_at = Some(now);
        }
    }

    /// 已经换成第 i 项（新窗口打开成功）
    pub fn switched(&mut self, i: usize) {
        self.current = i;
        self.lost_at = None;
        self.waiting_since = None;
    }

    pub fn step(&mut self, now: Instant, slots: &[Slot]) -> Step {
        let target = slots.iter().position(|s| s.settled(now));
        let Some(lost_at) = self.lost_at else {
            // 正在抓：上面有站稳的就切上去
            return match target {
                Some(t) if t < self.current => Step::Switch(t),
                _ => Step::Keep,
            };
        };
        if let Some(since) = self.waiting_since {
            // 等待中出现的也要站稳了才切（多放 3 秒等待画面，比切到程序的启动画面好）
            return match target {
                Some(t) => Step::Switch(t),
                None if now.saturating_duration_since(since) >= WAIT_STOP => Step::Stop,
                None => Step::Wait,
            };
        }
        let gone = now.saturating_duration_since(lost_at);
        if gone < GRACE {
            return Step::Hold;
        }
        // 同一项、更靠前的项，或者比能切的那个更靠前的项刚出现还没站稳：继续定格等它，不绕到下面去。
        // 它自己最多等 COOLDOWN 就站稳了；开开关关一直站不稳的，最多定格 GRACE + COOLDOWN
        let limit = target.unwrap_or(usize::MAX);
        let waiting_for = slots
            .iter()
            .enumerate()
            .any(|(i, s)| s.pending(now) && (i <= self.current || i < limit));
        if waiting_for && gone < GRACE + COOLDOWN {
            return Step::Hold;
        }
        match target {
            Some(t) => Step::Switch(t),
            None => {
                self.waiting_since = Some(now);
                Step::Wait
            }
        }
    }
}

/* ---------- 认窗口 ---------- */

/// 排着的一项：页面传来的
#[derive(Clone, Debug)]
pub struct Item {
    /// 程序完整路径（小写）；拿不到就是 None
    pub exe: Option<String>,
    pub cls: String,
    pub title: String,
}

/// 现在能共享的一个顶层窗口（Z 序从上到下）
#[derive(Clone, Debug)]
pub struct Win {
    pub hwnd: isize,
    pub pid: u32,
    /// 程序完整路径（小写）
    pub exe: Option<String>,
    pub cls: String,
    pub title: String,
}

/// 绑定着的窗口还在不在
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Alive {
    /// 关了（句柄失效或者换了进程）
    Gone,
    /// 还在但不可见（藏到托盘了）
    Hidden,
    /// 可见（最小化、在别的虚拟桌面上也算）
    Shown,
}

#[derive(Clone, Debug)]
struct Bound {
    hwnd: isize,
    pid: u32,
    /// 从什么时候开始连续可见
    visible_since: Option<Instant>,
    at_start: bool,
}

#[derive(Clone, Debug)]
struct Entry {
    item: Item,
    bound: Option<Bound>,
    /// 上一个窗口什么时候没了（只认这之后新出现的窗口）；从没绑定过 = None
    lost_at: Option<Instant>,
    retry_at: Option<Instant>,
}

pub struct Binder {
    entries: Vec<Entry>,
    /// 开始共享的时刻（第一次扫描）。开始以前就开着的窗口不会被自动认成哪一项
    start: Instant,
    /// 每个顶层窗口（含不可见的）第一次被看到的时间
    first_seen: HashMap<(isize, u32), Instant>,
}

impl Binder {
    /// bound：开始时页面直接给了窗口的项（下标、句柄、进程），这些算「开始时就开着」。
    /// all：现在所有顶层窗口（含不可见的），都记成开始以前就有的
    pub fn new(now: Instant, items: Vec<Item>, bound: &[(usize, isize, u32)], all: &[(isize, u32)]) -> Self {
        let mut entries: Vec<Entry> = items
            .into_iter()
            .map(|item| Entry { item, bound: None, lost_at: None, retry_at: None })
            .collect();
        for &(i, hwnd, pid) in bound {
            if let Some(e) = entries.get_mut(i) {
                e.bound = Some(Bound { hwnd, pid, visible_since: Some(now), at_start: true });
            }
        }
        Self {
            entries,
            start: now,
            first_seen: all.iter().map(|&k| (k, now)).collect(),
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// 第 i 项现在绑着的窗口
    pub fn window(&self, i: usize) -> Option<(isize, u32)> {
        self.entries.get(i)?.bound.as_ref().map(|b| (b.hwnd, b.pid))
    }

    pub fn title(&self, i: usize) -> &str {
        self.entries.get(i).map_or("", |e| e.item.title.as_str())
    }

    /// 第 i 项打不开：RETRY 以后再试
    pub fn failed(&mut self, i: usize, now: Instant) {
        if let Some(e) = self.entries.get_mut(i) {
            e.retry_at = Some(now + RETRY);
        }
    }

    /// 每次扫描调一次。all：所有顶层窗口（含不可见的）；wins：能共享的窗口（Z 序）；alive：查绑着的窗口还在不在
    pub fn update(&mut self, now: Instant, all: &[(isize, u32)], wins: &[Win], alive: impl Fn(isize, u32) -> Alive) {
        let present: HashSet<(isize, u32)> = all.iter().copied().collect();
        self.first_seen.retain(|k, _| present.contains(k));
        for &k in all {
            self.first_seen.entry(k).or_insert(now);
        }

        for e in &mut self.entries {
            let Some(b) = e.bound.as_mut() else { continue };
            match alive(b.hwnd, b.pid) {
                Alive::Gone => {
                    e.bound = None;
                    e.lost_at = Some(now);
                }
                Alive::Hidden => {
                    b.visible_since = None;
                    b.at_start = false;
                }
                Alive::Shown => {
                    b.visible_since.get_or_insert(now);
                    // 标题可能变了（浏览器换标签页），记最新的，下次挑候选时用
                    if let Some(w) = wins.iter().find(|w| w.hwnd == b.hwnd) {
                        e.item.title.clone_from(&w.title);
                    }
                }
            }
        }

        let mut used: HashSet<isize> = self.entries.iter().filter_map(|e| e.bound.as_ref().map(|b| b.hwnd)).collect();
        let start = self.start;
        for e in &mut self.entries {
            if e.bound.is_some() {
                continue;
            }
            // 只认开始共享以后、而且是这一项的窗口没了以后（往前放宽 EARLY）才出现的窗口：
            // 用户没选过的同程序窗口（比如另一个浏览器窗口）不能被自动共享出去
            let fresh = |w: &Win| {
                self.first_seen.get(&(w.hwnd, w.pid)).is_some_and(|&seen| {
                    seen > start && e.lost_at.map_or(true, |lost| seen + EARLY >= lost)
                })
            };
            let candidates: Vec<&Win> = wins
                .iter()
                .filter(|w| !used.contains(&w.hwnd) && same_kind(&e.item, w) && fresh(w))
                .collect();
            let Some(hit) = candidates
                .iter()
                .find(|w| w.title == e.item.title)
                .or_else(|| candidates.first())
                .copied()
            else {
                continue;
            };
            used.insert(hit.hwnd);
            e.item.title.clone_from(&hit.title);
            e.bound = Some(Bound { hwnd: hit.hwnd, pid: hit.pid, visible_since: Some(now), at_start: false });
        }
    }

    pub fn slots(&self, now: Instant) -> Vec<Slot> {
        self.entries
            .iter()
            .map(|e| {
                let b = e.bound.as_ref();
                Slot {
                    live: b.is_some_and(|b| b.visible_since.is_some()),
                    since: b.and_then(|b| b.visible_since),
                    settled_at_start: b.is_some_and(|b| b.at_start),
                    usable: e.retry_at.map_or(true, |t| now >= t),
                }
            })
            .collect()
    }
}

/// 是不是「同一种」窗口：同一个程序（完整路径）、同一个窗口类名。
/// 商店应用的窗口都属于 ApplicationFrameHost，要标题也一样；拿不到程序路径的，用类名 + 标题
fn same_kind(item: &Item, w: &Win) -> bool {
    if item.cls != w.cls {
        return false;
    }
    match (&item.exe, &w.exe) {
        (Some(a), Some(b)) => a == b && (!a.ends_with("\\applicationframehost.exe") || item.title == w.title),
        _ => item.title == w.title,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);

    /// 每 250 ms 跑一步的时间线。events：(毫秒, 第几项, 开/关)
    fn run(start_live: &[bool], current: usize, events: &[(u64, usize, bool)], until_ms: u64) -> Vec<(u64, Step)> {
        let t0 = Instant::now();
        let mut slots: Vec<Slot> = start_live
            .iter()
            .map(|&live| Slot { live, since: live.then_some(t0), settled_at_start: live, usable: true })
            .collect();
        let mut chain = Chain::new(current);
        let mut out = Vec::new();
        let mut ms = 0;
        while ms <= until_ms {
            let now = t0 + MS * ms as u32;
            for &(_, i, on) in events.iter().filter(|e| e.0 == ms) {
                slots[i] = if on {
                    Slot { live: true, since: Some(now), settled_at_start: false, usable: true }
                } else {
                    Slot { usable: true, ..Slot::default() }
                };
            }
            if chain.capturing() && !slots[chain.current()].live {
                chain.lost(now);
            }
            let step = chain.step(now, &slots);
            if let Step::Switch(i) = step {
                chain.switched(i);
            }
            if step == Step::Stop {
                out.push((ms, step));
                break;
            }
            if out.last().map_or(true, |&(_, s)| s != step) {
                out.push((ms, step));
            }
            ms += 250;
        }
        out
    }

    fn switches(steps: &[(u64, Step)]) -> Vec<(u64, usize)> {
        steps.iter().filter_map(|&(ms, s)| if let Step::Switch(i) = s { Some((ms, i)) } else { None }).collect()
    }

    #[test]
    fn 关了定格一秒再换下一个() {
        let s = run(&[true, true, true], 0, &[(1000, 0, false)], 4000);
        assert_eq!(switches(&s), vec![(2000, 1)]);
        assert!(s.contains(&(1000, Step::Hold)));
    }

    #[test]
    fn 上面的开满三秒切回去() {
        let s = run(&[false, true], 1, &[(1000, 0, true)], 6000);
        assert_eq!(switches(&s), vec![(4000, 0)]);
    }

    #[test]
    fn 三秒内又关了不切() {
        let s = run(&[false, true], 1, &[(1000, 0, true), (3000, 0, false)], 8000);
        assert!(switches(&s).is_empty());
    }

    #[test]
    fn 每两秒开关一次一直不上切() {
        let events: Vec<_> = (0..10).map(|k| (1000 + k * 2000, 0, k % 2 == 0)).collect();
        let s = run(&[false, true], 1, &events, 21000);
        assert!(switches(&s).is_empty(), "{s:?}");
    }

    #[test]
    fn 关了半秒同一项又出现直接接回不绕到下面() {
        let s = run(&[true, true], 0, &[(1000, 0, false), (1500, 0, true)], 8000);
        // 1500 重现，4500 站稳，接回第 0 项；中间不出现 Switch(1)
        assert_eq!(switches(&s), vec![(4500, 0)]);
        assert!(s.iter().all(|&(ms, st)| !(1000..4500).contains(&ms) || st == Step::Hold), "{s:?}");
    }

    #[test]
    fn 定格不超过一秒加冷却() {
        // 第 0 项一直开开关关站不稳：最多定格 GRACE + COOLDOWN 就换到下面
        let events: Vec<_> = (0..20).map(|k| (1000 + 250 + k * 500, 0, k % 2 == 0)).collect();
        let s = run(&[true, true], 0, &[(1000, 0, false)].into_iter().chain(events).collect::<Vec<_>>(), 12000);
        let sw = switches(&s);
        assert_eq!(sw.first().map(|x| x.1), Some(1), "{s:?}");
        assert!(sw[0].0 <= 1000 + 4000, "{s:?}");
    }

    #[test]
    fn 全关了等待然后恢复() {
        let s = run(&[true, false], 0, &[(1000, 0, false), (10000, 1, true)], 16000);
        assert!(s.contains(&(2000, Step::Wait)), "{s:?}");
        // 等待中出现的也要站稳：10000 + 3000
        assert_eq!(switches(&s), vec![(13000, 1)]);
    }

    #[test]
    fn 等五分钟没开就停() {
        let s = run(&[true], 0, &[(1000, 0, false)], 400_000);
        assert_eq!(s.last(), Some(&(2000 + 300_000, Step::Stop)), "{s:?}");
    }

    #[test]
    fn 两项同时站稳取靠前的() {
        let s = run(&[false, false, true], 2, &[(1000, 1, true), (1000, 0, true)], 6000);
        assert_eq!(switches(&s), vec![(4000, 0)]);
    }

    #[test]
    fn 最小化不算关() {
        // 调用方把最小化的窗口当成开着（live），所以一直 Keep
        let s = run(&[true, true], 0, &[], 5000);
        assert_eq!(s, vec![(0, Step::Keep)]);
    }

    #[test]
    fn 打不开的项跳过() {
        let t0 = Instant::now();
        let ok = Slot { live: true, since: Some(t0), settled_at_start: true, usable: true };
        let mut chain = Chain::new(2);
        let slots = [Slot { usable: false, ..ok }, ok, ok];
        assert_eq!(chain.step(t0, &slots), Step::Switch(1));
    }

    fn win(hwnd: isize, exe: &str, cls: &str, title: &str) -> Win {
        Win { hwnd, pid: hwnd as u32, exe: Some(exe.into()), cls: cls.into(), title: title.into() }
    }

    fn item(exe: &str, cls: &str, title: &str) -> Item {
        Item { exe: Some(exe.into()), cls: cls.into(), title: title.into() }
    }

    const NOTEPAD: &str = "c:\\windows\\notepad.exe";

    #[test]
    fn 不认开始以前就开着的同程序窗口() {
        let t0 = Instant::now();
        let b = win(2, NOTEPAD, "Notepad", "b.txt");
        let all = [(1, 1), (2, 2)];
        let mut binder = Binder::new(t0, vec![item(NOTEPAD, "Notepad", "a.txt")], &[(0, 1, 1)], &all);
        // a 关了：b 是开始以前就开着的，不能自动接上
        binder.update(t0 + MS * 5000, &[(2, 2)], std::slice::from_ref(&b), |h, _| if h == 1 { Alive::Gone } else { Alive::Shown });
        assert_eq!(binder.window(0), None);
        // 新开一个记事本：接上
        let c = win(3, NOTEPAD, "Notepad", "无标题");
        binder.update(t0 + MS * 6000, &[(2, 2), (3, 3)], &[b, c], |_, _| Alive::Shown);
        assert_eq!(binder.window(0), Some((3, 3)));
    }

    #[test]
    fn 游戏先建新窗口再关旧的也认() {
        let t0 = Instant::now();
        let old = win(1, "d:\\game\\game.exe", "UnityWndClass", "Game");
        let mut binder = Binder::new(t0, vec![item("d:\\game\\game.exe", "UnityWndClass", "Game")], &[(0, 1, 1)], &[(1, 1)]);
        let new = win(2, "d:\\game\\game.exe", "UnityWndClass", "Game");
        // 10 秒时新窗口出现，旧的还在
        binder.update(t0 + MS * 10_000, &[(1, 1), (2, 2)], &[old.clone(), new.clone()], |_, _| Alive::Shown);
        assert_eq!(binder.window(0), Some((1, 1)));
        // 半秒后旧的关了：认新的
        binder.update(t0 + MS * 10_500, &[(2, 2)], &[new], |h, _| if h == 1 { Alive::Gone } else { Alive::Shown });
        assert_eq!(binder.window(0), Some((2, 2)));
        let s = binder.slots(t0 + MS * 10_500);
        assert!(s[0].live && !s[0].settled_at_start);
    }

    #[test]
    fn 同程序多个新窗口优先标题相同的() {
        let t0 = Instant::now();
        let mut binder = Binder::new(t0, vec![item(NOTEPAD, "Notepad", "b.txt")], &[], &[]);
        let x = win(5, NOTEPAD, "Notepad", "a.txt");
        let y = win(6, NOTEPAD, "Notepad", "b.txt");
        binder.update(t0 + MS * 500, &[(5, 5), (6, 6)], &[x, y], |_, _| Alive::Shown);
        assert_eq!(binder.window(0), Some((6, 6)));
    }

    #[test]
    fn 商店应用要标题相同() {
        let t0 = Instant::now();
        let host = "c:\\windows\\system32\\applicationframehost.exe";
        let mut binder = Binder::new(t0, vec![item(host, "ApplicationFrameWindow", "计算器")], &[], &[]);
        let other = win(7, host, "ApplicationFrameWindow", "设置");
        binder.update(t0 + MS * 500, &[(7, 7)], &[other], |_, _| Alive::Shown);
        assert_eq!(binder.window(0), None);
    }

    #[test]
    fn 藏到托盘算关再显示要重新站稳() {
        let t0 = Instant::now();
        let mut binder = Binder::new(t0, vec![item(NOTEPAD, "Notepad", "a")], &[(0, 1, 1)], &[(1, 1)]);
        binder.update(t0 + MS * 1000, &[(1, 1)], &[], |_, _| Alive::Hidden);
        assert!(!binder.slots(t0 + MS * 1000)[0].live);
        assert_eq!(binder.window(0), Some((1, 1)));
        let w = win(1, NOTEPAD, "Notepad", "a");
        binder.update(t0 + MS * 2000, &[(1, 1)], &[w], |_, _| Alive::Shown);
        let s = binder.slots(t0 + MS * 2000)[0];
        assert!(s.live && !s.settled_at_start && s.since == Some(t0 + MS * 2000));
    }

    #[test]
    fn 一个窗口只给一项() {
        let t0 = Instant::now();
        let it = item(NOTEPAD, "Notepad", "a");
        let mut binder = Binder::new(t0, vec![it.clone(), it], &[], &[]);
        binder.update(t0 + MS * 500, &[(9, 9)], &[win(9, NOTEPAD, "Notepad", "a")], |_, _| Alive::Shown);
        assert_eq!(binder.window(0), Some((9, 9)));
        assert_eq!(binder.window(1), None);
    }
}

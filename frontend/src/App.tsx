import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AppWindow, Archive, Briefcase, ChevronRight, Copy, Fingerprint, Gamepad2, HardDrive, Home, Info, Layers, LayoutGrid, Lock, Menu, Pin, Play, Plus, RefreshCw, Search, Settings, Shield, Smartphone, Trash2, User, X, Zap } from 'lucide-react'
import { call, hasBridge } from './bridge'

type Space = { id: string; name: string; icon: string; accent_color: string; description: string; profile_kind: string; profile_user_id: number | null; is_pinned: boolean; sort_order: number; created_at: number; last_active_at: number | null }
type AppInfo = { package_name: string; app_name: string; version_name: string; version_code: number; is_system: boolean; icon_base64?: string }
type Instance = { id: string; package_name: string; space_id: string | null; profile_user_id: number; profile_kind: string; display_name: string; status: string; created_at: number }
type ActivityItem = { id: number; event_type: string; message: string; space_id: string | null; created_at: number }
type DiagProfile = { user_id: number; is_main: boolean; is_managed_profile: boolean; managed_candidate: boolean; classification: string; classification_label: string; classification_certain: boolean; is_quiet_mode: boolean }
type ShizukuStatus = { installed: boolean; package_name: string; version_name: string | null; launchable: boolean; state: string; ready: boolean; note: string }
type Diag = { profiles?: DiagProfile[]; provisioning_managed_profile_allowed?: boolean; is_profile_owner?: boolean; native_loaded?: boolean; device?: string; sdk_int?: number; biometric?: { available?: boolean; can_authenticate_code?: number }; shizuku?: ShizukuStatus }
type Page = 'dashboard' | 'spaces' | 'apps' | 'instances' | 'storage' | 'activity' | 'security' | 'backup' | 'settings' | 'about'

const PAGES: { id: Page; label: string; icon: React.ReactNode; group: 'utama' | 'lainnya' }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Home size={18} />, group: 'utama' },
  { id: 'spaces', label: 'Spaces', icon: <Layers size={18} />, group: 'utama' },
  { id: 'apps', label: 'Apps', icon: <AppWindow size={18} />, group: 'utama' },
  { id: 'instances', label: 'Instance', icon: <Copy size={18} />, group: 'utama' },
  { id: 'storage', label: 'Storage', icon: <HardDrive size={18} />, group: 'lainnya' },
  { id: 'activity', label: 'Activity', icon: <Activity size={18} />, group: 'lainnya' },
  { id: 'security', label: 'Security Center', icon: <Shield size={18} />, group: 'lainnya' },
  { id: 'backup', label: 'Backup & Restore', icon: <Archive size={18} />, group: 'lainnya' },
  { id: 'settings', label: 'Settings', icon: <Settings size={18} />, group: 'lainnya' },
  { id: 'about', label: 'About', icon: <Info size={18} />, group: 'lainnya' },
]
const BOTTOM: Page[] = ['dashboard', 'spaces', 'apps', 'instances']
const ACCENTS = ['#168BFF', '#36B6FF', '#65D5FF', '#35D39A', '#FFBE55', '#FF647C']
const SPACE_ICONS = [
  { id: 'layers', label: 'Layers' }, { id: 'home', label: 'Home' },
  { id: 'briefcase', label: 'Briefcase' }, { id: 'gamepad-2', label: 'Gaming' }, { id: 'user', label: 'Personal' },
]

function isolationLabel(s: Space, spaces: Space[]): { text: string; cls: string } {
  if (s.profile_user_id === null) return { text: 'belum diprovisioning — profil Android belum ada', cls: 'warn' }
  const sharing = spaces.filter(x => x.profile_user_id === s.profile_user_id).length > 1
  if (sharing) return { text: `berbagi profil ${s.profile_kind} (user ${s.profile_user_id}) — sesi sama`, cls: 'warn' }
  return { text: `profil ${s.profile_kind} (user ${s.profile_user_id})`, cls: 'ok' }
}

function SpaceIcon({ icon, size = 22 }: { icon: string; size?: number }) {
  if (icon === 'briefcase') return <Briefcase size={size} />
  if (icon === 'gamepad-2') return <Gamepad2 size={size} />
  if (icon === 'user') return <User size={size} />
  if (icon === 'home') return <Home size={size} />
  return <Layers size={size} />
}

function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 108 108" aria-hidden="true">
      <circle cx="54" cy="54" r="44" fill="none" stroke="#36B6FF" strokeWidth="6" />
      <path d="M14 76 C30 96 78 96 94 32" fill="none" stroke="#168BFF" strokeWidth="5" strokeLinecap="round" />
      <path d="M40 76 L40 32 L48 32 L60 54 L60 32 L68 32 L68 76 L60 76 L48 54 L48 76 Z" fill="#65D5FF" />
      <circle cx="94" cy="32" r="5.5" fill="#F3F7FF" />
    </svg>
  )
}

function fmtBytes(v: unknown): string {
  const n = Number(v ?? 0)
  if (!n || n < 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let x = n
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++ }
  return `${x.toFixed(1)} ${u[i]}`
}

function fmtTime(ts: number): string {
  if (!ts) return '—'
  const ms = ts < 1e12 ? ts * 1000 : ts
  try { return new Date(ms).toLocaleString('id-ID') } catch { return String(ts) }
}

export default function App() {
  const [page, setPage] = useState<Page>('dashboard')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [toast, setToast] = useState('')
  const [diag, setDiag] = useState<Diag | null>(null)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [apps, setApps] = useState<AppInfo[]>([])
  const [instances, setInstances] = useState<Instance[]>([])
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [storage, setStorage] = useState<Record<string, unknown> | null>(null)
  const [shizuku, setShizuku] = useState<ShizukuStatus | null>(null)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('pin')
  const [activeSpace, setActiveSpace] = useState('')
  const [newName, setNewName] = useState('')
  const [newProfile, setNewProfile] = useState('')
  const [newIcon, setNewIcon] = useState('layers')
  const [newAccent, setNewAccent] = useState(ACCENTS[0])
  const [pin, setPin] = useState('')
  const [backupText, setBackupText] = useState('')
  const [selApp, setSelApp] = useState('')
  const [selSpace, setSelSpace] = useState('')
  const [appSearch, setAppSearch] = useState('')
  const [scanning, setScanning] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [editName, setEditName] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState('')
  const [activityFilter, setActivityFilter] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerSpace, setPickerSpace] = useState('')
  const [pickerSel, setPickerSel] = useState<string[]>([])
  const [menuId, setMenuId] = useState('')
  const toastTimer = useRef<number | undefined>(undefined)

  const show = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 4500)
  }, [])

  const report = useCallback(<T,>(r: { ok: boolean; data?: T; error?: string }): T | null => {
    if (!r.ok) { show(r.error ?? 'Operasi gagal'); return null }
    return (r.data ?? null) as T | null
  }, [show])

  const loadSpaces = useCallback(() => {
    const d = report(call<Space[]>(b => b.listSpaces(search, sort)))
    if (d) setSpaces(d)
  }, [search, sort, report])

  const loadAll = useCallback(() => {
    const d = report(call<Diag>(b => b.getDiagnostics()))
    if (d) { setDiag(d); if (d.shizuku) setShizuku(d.shizuku) }
    loadSpaces()
    const ins = report(call<Instance[]>(b => b.listInstances()))
    if (ins) setInstances(ins)
    const act = report(call<ActivityItem[]>(b => b.listActivity(activityFilter)))
    if (act) setActivity(act)
    const st = report(call<Record<string, unknown>>(b => b.getStorage()))
    if (st) setStorage(st)
    const pref = call<string | null>(b => b.getPreference('active_space'))
    if (pref.ok && typeof pref.data === 'string' && pref.data) setActiveSpace(pref.data)
  }, [loadSpaces, activityFilter, report])

  useEffect(() => { loadAll() }, [loadAll])
  useEffect(() => {
    window.onNexusBiometricResult = (ok, msg) => show(ok ? 'Biometric berhasil' : `Biometric gagal: ${msg}`)
    window.onNexusShizukuPermission = granted => {
      show(granted ? 'Izin Shizuku diberikan' : 'Izin Shizuku ditolak')
      const s = report(call<ShizukuStatus>(b => b.getShizukuStatus()))
      if (s) setShizuku(s)
    }
    window.onNexusShizukuInstallResult = (ok, msg) => { show(msg); if (ok) loadAll() }
  }, [show, report, loadAll])

  const bridgeOk = hasBridge()
  const profiles = diag?.profiles ?? []
  const activeSpaceObj = spaces.find(s => s.id === activeSpace)
  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase()
    if (!q) return apps
    return apps.filter(a => a.app_name.toLowerCase().includes(q) || a.package_name.toLowerCase().includes(q))
  }, [apps, appSearch])

  const go = (p: Page) => { setPage(p); setSheetOpen(false) }

  const chooseActiveSpace = (s: Space) => {
    setActiveSpace(s.id)
    report(call(b => b.setPreference('active_space', s.id)))
    report(call(b => b.touchSpace(s.id)))
    show(`Space aktif: ${s.name}`)
  }

  const scan = () => {
    if (scanning) return
    setScanning(true)
    window.setTimeout(() => {
      const d = report(call<AppInfo[]>(b => b.scanApps()))
      if (d) { setApps(d); show(`${d.length} aplikasi terdeteksi dari PackageManager`) }
      setScanning(false)
    }, 60)
  }

  const createSpace = () => {
    if (!newName.trim()) { show('Isi nama space dulu'); return }
    const prof = profiles.find(p => String(p.user_id) === newProfile)
    const kind = !prof ? 'UNKNOWN' : prof.is_main ? 'MAIN' : prof.classification === 'MANAGED_CURRENT' ? 'MANAGED' : 'UNKNOWN'
    const d = report(call<Space>(b => b.createSpace(JSON.stringify({
      name: newName.trim(), icon: newIcon, accent_color: newAccent, description: '',
      profile_kind: kind, profile_user_id: prof ? prof.user_id : null,
    }))))
    if (d) { show(`Space ${d.name} dibuat`); setNewName(''); loadSpaces() }
  }

  const createInstance = () => {
    const space = spaces.find(s => s.id === selSpace)
    if (!space) { show('Pilih space dulu'); return }
    if (space.profile_user_id === null) { show('Space belum diprovisioning — instance tidak bisa dibuat'); return }
    if (!selApp) { show('Pilih aplikasi dulu (scan di halaman Apps)'); return }
    const app = apps.find(a => a.package_name === selApp)
    const d = report(call<Instance>(b => b.createInstance(JSON.stringify({
      package_name: selApp, space_id: space.id, profile_user_id: space.profile_user_id,
      profile_kind: space.profile_kind, display_name: app?.app_name ?? selApp,
    }))))
    if (d) { show('Instance dibuat. Launch untuk membuka di profil nyata.'); loadAll() }
  }

  const pinShortcut = (i: Instance) => {
    const space = spaces.find(s => s.id === i.space_id)
    const label = space ? `${i.display_name} · ${space.name}` : i.display_name
    const r = call(b => b.requestPinShortcut(i.package_name, i.profile_user_id, label))
    show(r.ok ? 'Permintaan shortcut dikirim ke launcher' : (r.error ?? 'gagal'))
  }

  const installViaShizuku = (i: Instance) => {
    const r = call(b => b.installExistingViaShizuku(i.package_name, i.profile_user_id))
    show(r.ok ? 'install-existing dimulai via Shizuku…' : (r.error ?? 'gagal'))
  }

  const openPicker = () => {
    setPickerSpace(activeSpace || spaces[0]?.id || '')
    setPickerSel([])
    setPickerOpen(true)
    if (apps.length === 0) scan()
  }

  const togglePickerSel = (pkg: string) =>
    setPickerSel(prev => prev.includes(pkg) ? prev.filter(p => p !== pkg) : [...prev, pkg])

  const confirmPicker = () => {
    const space = spaces.find(s => s.id === pickerSpace)
    if (!space) { show('Pilih space tujuan dulu'); return }
    if (space.profile_user_id === null) { show('Space tujuan belum diprovisioning — instance tidak bisa dibuat'); return }
    if (pickerSel.length === 0) { show('Centang minimal satu aplikasi'); return }
    let okCount = 0; let failCount = 0; let lastErr = ''
    for (const pkg of pickerSel) {
      const app = apps.find(a => a.package_name === pkg)
      const r = call<Instance>(b => b.createInstance(JSON.stringify({
        package_name: pkg, space_id: space.id, profile_user_id: space.profile_user_id,
        profile_kind: space.profile_kind, display_name: app?.app_name ?? pkg,
      })))
      if (r.ok) okCount++; else { failCount++; lastErr = r.error ?? 'gagal' }
    }
    show(failCount === 0
      ? `${okCount} instance ditambahkan ke ${space.name}`
      : `${okCount} berhasil, ${failCount} gagal (${lastErr})`)
    if (okCount > 0) { setPickerOpen(false); setActiveSpace(space.id); loadAll() }
  }

  const activeInstances = activeSpace ? instances.filter(i => i.space_id === activeSpace) : instances

  const renderInstanceTile = (i: Instance) => {
    const app = apps.find(a => a.package_name === i.package_name)
    return (
      <div className="tile-wrap" key={i.id}>
        <button className="tile" onClick={() => { const r = call(b => b.launchApp(i.package_name, i.profile_user_id)); show(r.ok ? `Membuka ${i.display_name}…` : (r.error ?? 'gagal')) }}>
          {app?.icon_base64
            ? <img alt="" className="tile-icon" src={`data:image/png;base64,${app.icon_base64}`} />
            : <span className="tile-icon fallback"><AppWindow size={26} /></span>}
          <span className="tile-label">{i.display_name}</span>
          <span className="tile-sub">user {i.profile_user_id}</span>
        </button>
        <button className="tile-menu-btn" aria-label={`Menu ${i.display_name}`} onClick={() => setMenuId(menuId === i.id ? '' : i.id)}><Menu size={15} /></button>
        {menuId === i.id && <div className="tile-menu">
          <button onClick={() => { setMenuId(''); const r = call(b => b.launchApp(i.package_name, i.profile_user_id)); show(r.ok ? 'Launch dimulai' : (r.error ?? 'gagal')) }}><Play size={14} /> Launch</button>
          <button onClick={() => { setMenuId(''); pinShortcut(i) }}><LayoutGrid size={14} /> Buat Shortcut</button>
          <button onClick={() => { setMenuId(''); installViaShizuku(i) }}><Zap size={14} /> Pasang via Shizuku</button>
          <button className="danger-text" onClick={() => { setMenuId(''); report(call(b => b.deleteInstance(i.id))); loadAll() }}><Trash2 size={14} /> Hapus metadata</button>
        </div>}
      </div>
    )
  }

  const shizukuStateLabel = (s: ShizukuStatus | null): string => {
    if (!s) return 'belum dibaca'
    switch (s.state) {
      case 'READY': return 'Siap (READY)'
      case 'NO_PERMISSION': return 'Berjalan, izin belum diberikan'
      case 'NOT_RUNNING': return 'Terpasang, belum berjalan'
      default: return 'Tidak terpasang'
    }
  }

  const pageTitle = PAGES.find(p => p.id === page)?.label ?? 'Dashboard'

  return (
    <div className="app">
      <aside className="side">
        <div className="brand"><LogoMark /><div><div className="brand-name">NEXUS SPACE</div><div className="brand-sub">Multi Space jujur</div></div></div>
        <div className="nav-group">Utama</div>
        <nav className="nav">{PAGES.filter(p => p.group === 'utama').map(p => (
          <button key={p.id} className={page === p.id ? 'active' : ''} onClick={() => go(p.id)}>{p.icon}<span>{p.label}</span></button>
        ))}</nav>
        <div className="nav-group">Lainnya</div>
        <nav className="nav">{PAGES.filter(p => p.group === 'lainnya').map(p => (
          <button key={p.id} className={page === p.id ? 'active' : ''} onClick={() => go(p.id)}>{p.icon}<span>{p.label}</span></button>
        ))}</nav>
        <div className="side-foot">
          <span className={`dot ${bridgeOk ? 'on' : 'off'}`} />
          <span>{bridgeOk ? 'Bridge Android aktif' : 'Preview browser'}</span>
        </div>
      </aside>

      <div className="shell">
        <header className="topbar">
          <div className="topbar-brand"><LogoMark size={26} /><span className="topbar-title">NEXUS SPACE</span></div>
          <div className="topbar-chips">
            <select className="space-switch" aria-label="Ganti space aktif" value={activeSpace}
              onChange={e => { const s = spaces.find(x => x.id === e.target.value); if (s) chooseActiveSpace(s) }}>
              <option value="">Pilih space…</option>
              {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <span className="chip">{profiles.length} profil nyata</span>
            <span className={`chip ${diag?.native_loaded ? 'ok' : 'warn'}`}>{diag?.native_loaded ? 'Core aktif' : 'Core belum terbaca'}</span>
          </div>
        </header>

        <main className="main">
          <div className="page" key={page}>
            {!bridgeOk && <div className="card notice"><span className="badge err">bridge Android tidak tersedia</span>
              <p className="muted">Ini preview browser. Tidak ada data palsu yang ditampilkan. Pasang APK Nexus Space di Android untuk profil, aplikasi, dan space nyata.</p></div>}

            {page === 'dashboard' && <>
              <section className="hero">
                <div className="hero-top">
                  <div>
                    <div className="hero-eyebrow">Space aktif</div>
                    <h1>{activeSpaceObj?.name ?? 'Belum dipilih'}</h1>
                    {activeSpaceObj
                      ? <span className={`badge ${isolationLabel(activeSpaceObj, spaces).cls}`}>{isolationLabel(activeSpaceObj, spaces).text}</span>
                      : <p className="muted">Pilih space di bawah atau buat space bawaan untuk mulai.</p>}
                  </div>
                  <span className="hero-icon" style={{ color: activeSpaceObj?.accent_color ?? '#36B6FF' }}>
                    <SpaceIcon icon={activeSpaceObj?.icon ?? 'layers'} size={40} />
                  </span>
                </div>
                <div className="hero-meta">
                  <span>{diag?.device ?? 'Perangkat belum terbaca'}{diag?.sdk_int ? ` · Android SDK ${diag.sdk_int}` : ''}</span>
                  <span>{diag?.provisioning_managed_profile_allowed ? 'Provisioning Work Profile diizinkan' : 'Provisioning Work Profile tidak tersedia/sudah ada'}</span>
                </div>
              </section>

              {spaces.length > 0 && <div className="space-pills" role="tablist" aria-label="Ganti space">
                {spaces.map(s => (
                  <button key={s.id} role="tab" aria-selected={s.id === activeSpace}
                    className={`space-pill ${s.id === activeSpace ? 'active' : ''}`}
                    style={s.id === activeSpace ? { borderColor: s.accent_color, color: s.accent_color } : undefined}
                    onClick={() => chooseActiveSpace(s)}>
                    <SpaceIcon icon={s.icon} size={15} /> {s.name}
                  </button>))}
              </div>}

              <button className="add-app-btn" onClick={openPicker}>
                <span className="add-app-plus"><Plus size={26} /></span>
                <span><strong>Tambah Aplikasi</strong><small>Pilih aplikasi untuk space {activeSpaceObj?.name ?? 'tujuan'}</small></span>
              </button>

              <h2 className="section-title">Aplikasi di {activeSpaceObj?.name ?? 'semua space'}</h2>
              {activeInstances.length === 0
                ? <div className="card empty"><p className="muted">Belum ada instance di space ini. Tekan “Tambah Aplikasi” untuk memilih dari hasil scan.</p></div>
                : <div className="app-grid">{activeInstances.map(renderInstanceTile)}</div>}

              <div className="stats">
                <div className="stat"><span className="stat-num">{spaces.length}</span><span className="stat-label">Spaces</span></div>
                <div className="stat"><span className="stat-num">{apps.length}</span><span className="stat-label">Aplikasi ter-scan</span></div>
                <div className="stat"><span className="stat-num">{instances.length}</span><span className="stat-label">Instances</span></div>
                <div className="stat"><span className="stat-num">{storage ? fmtBytes(storage.free_bytes) : '—'}</span><span className="stat-label">Storage bebas</span></div>
              </div>

              <div className="quick">
                <button className="btn" onClick={loadAll}><RefreshCw size={16} /> Muat ulang</button>
                <button className="btn ghost" onClick={() => { if (report(call(b => b.seedDefaults()))) { loadSpaces(); show('Space bawaan siap') } }}>Buat space bawaan</button>
                <button className="btn ghost" onClick={() => { const r = call(b => b.provisionWorkProfile()); show(r.ok ? 'Intent provisioning Work Profile dimulai — ikuti layar sistem' : (r.error ?? 'gagal')) }}>Provision Work Profile</button>
                <button className="btn ghost" onClick={() => { go('apps'); scan() }}><Smartphone size={16} /> Scan aplikasi</button>
              </div>

              <h2 className="section-title">Profil Android nyata</h2>
              {profiles.length === 0
                ? <div className="card empty"><p className="muted">Diagnostik profil belum tersedia.</p></div>
                : <div className="grid">{profiles.map(p => (
                  <div className="card profile-card" key={p.user_id}>
                    <div className="row between"><strong>User {p.user_id}</strong><span className={`badge ${p.classification_certain ? 'ok' : 'warn'}`}>{p.classification_certain ? 'pasti' : 'kandidat'}</span></div>
                    <p className="muted">{p.classification_label}</p>
                    <p className="dim">{p.is_quiet_mode ? 'Quiet mode aktif (profil terkunci/terjeda)' : 'Quiet mode tidak aktif'}</p>
                  </div>))}</div>}

              <h2 className="section-title">Spaces</h2>
              {spaces.length === 0
                ? <div className="card empty"><p className="muted">Belum ada space. Gunakan “Buat space bawaan” setelah bridge Android tersedia.</p></div>
                : <div className="grid">{spaces.map(s => { const iso = isolationLabel(s, spaces); return (
                  <div className="card space-card" key={s.id} style={{ borderTopColor: s.accent_color }}>
                    <div className="row between">
                      <span className="space-icon" style={{ color: s.accent_color }}><SpaceIcon icon={s.icon} /></span>
                      {s.id === activeSpace && <span className="badge ok">aktif</span>}
                      {s.is_pinned && <Pin size={14} />}
                    </div>
                    <strong className="space-name">{s.name}</strong>
                    <p><span className={`badge ${iso.cls}`}>{iso.text}</span></p>
                    {s.description && <p className="dim">{s.description}</p>}
                    <button className="btn ghost small" onClick={() => chooseActiveSpace(s)}>Jadikan aktif</button>
                  </div>) })}</div>}

              <h2 className="section-title">Aktivitas terakhir</h2>
              <div className="card">
                {activity.length === 0 ? <p className="muted">Belum ada aktivitas tercatat.</p>
                  : <ul className="activity-list">{activity.slice(0, 5).map(a => (
                    <li key={a.id}><span className="badge">{a.event_type}</span><span>{a.message}</span><span className="dim">{fmtTime(a.created_at)}</span></li>))}</ul>}
                <button className="btn ghost small" onClick={() => go('activity')}>Lihat semua <ChevronRight size={14} /></button>
              </div>
            </>}

            {page === 'spaces' && <>
              <h1 className="page-title">My Spaces</h1>
              <p className="page-sub">Space logis Nexus yang dipetakan ke profil Android nyata. Membuat space tidak membuat profil Android baru.</p>
              <div className="card"><div className="form-row">
                <input placeholder="Cari space" value={search} onChange={e => setSearch(e.target.value)} />
                <select value={sort} onChange={e => setSort(e.target.value)}><option value="pin">Pin & urutan</option><option value="name">Nama</option><option value="recent">Terakhir aktif</option></select>
                <button className="btn" onClick={loadSpaces}><Search size={16} /> Cari</button></div></div>
              <div className="card"><h3>Buat space logis</h3>
                <div className="form-col">
                  <input placeholder="Nama space" value={newName} onChange={e => setNewName(e.target.value)} />
                  <select value={newProfile} onChange={e => setNewProfile(e.target.value)}>
                    <option value="">Belum diprovisioning (tanpa profil)</option>
                    {profiles.map(p => <option key={p.user_id} value={p.user_id}>{p.classification_label} — user {p.user_id}</option>)}
                  </select>
                  <div className="form-row">
                    <select value={newIcon} onChange={e => setNewIcon(e.target.value)}>{SPACE_ICONS.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}</select>
                    <div className="swatches">{ACCENTS.map(c => (
                      <button key={c} aria-label={`Warna ${c}`} className={`swatch ${newAccent === c ? 'sel' : ''}`} style={{ background: c }} onClick={() => setNewAccent(c)} />))}</div>
                  </div>
                  <button className="btn" onClick={createSpace}><Plus size={16} /> Buat space</button>
                </div>
                <p className="dim">Profil tujuan diambil dari diagnostik perangkat. Space yang berbagi profil berbagi data & sesi dengan profil itu.</p></div>
              {spaces.length === 0
                ? <div className="card empty"><p className="muted">Belum ada space yang cocok.</p></div>
                : <div className="grid">{spaces.map(s => { const iso = isolationLabel(s, spaces); return (
                  <div className="card space-card" key={s.id} style={{ borderTopColor: s.accent_color }}>
                    <div className="row between"><span className="space-icon" style={{ color: s.accent_color }}><SpaceIcon icon={s.icon} /></span>{s.id === activeSpace && <span className="badge ok">aktif</span>}</div>
                    {editingId === s.id
                      ? <div className="form-row"><input value={editName} onChange={e => setEditName(e.target.value)} />
                          <button className="btn small" onClick={() => { if (editName.trim()) { report(call(b => b.updateSpace(JSON.stringify({ ...s, name: editName.trim() })))); setEditingId(''); loadSpaces() } }}>Simpan</button>
                          <button className="btn ghost small" onClick={() => setEditingId('')}>Batal</button></div>
                      : <strong className="space-name">{s.name}</strong>}
                    <p><span className={`badge ${iso.cls}`}>{iso.text}</span></p>
                    <div className="row wrap">
                      <button className="btn ghost small" onClick={() => chooseActiveSpace(s)}>Aktifkan</button>
                      <button className="btn ghost small" onClick={() => { report(call(b => b.pinSpace(s.id, !s.is_pinned))); loadSpaces() }}><Pin size={14} /> {s.is_pinned ? 'Lepas pin' : 'Pin'}</button>
                      <button className="btn ghost small" onClick={() => { setEditingId(s.id); setEditName(s.name) }}>Rename</button>
                      {confirmDeleteId === s.id
                        ? <><button className="btn danger small" onClick={() => { report(call(b => b.deleteSpace(s.id))); setConfirmDeleteId(''); loadSpaces() }}>Yakin hapus metadata?</button>
                            <button className="btn ghost small" onClick={() => setConfirmDeleteId('')}>Batal</button></>
                        : <button className="btn danger small" onClick={() => setConfirmDeleteId(s.id)}><Trash2 size={14} /> Hapus</button>}
                    </div>
                    <p className="dim">Hapus hanya menghapus metadata Nexus; profil Android tidak dihapus.</p>
                  </div>) })}</div>}
            </>}

            {page === 'apps' && <>
              <h1 className="page-title">Applications</h1>
              <p className="page-sub">Daftar nyata dari PackageManager perangkat.</p>
              <div className="quick">
                <button className="btn" onClick={scan} disabled={scanning}><Smartphone size={16} /> {scanning ? 'Memindai…' : 'Scan aplikasi terpasang'}</button>
              </div>
              {apps.length > 0 && <div className="card"><input placeholder="Filter nama / package" value={appSearch} onChange={e => setAppSearch(e.target.value)} /></div>}
              {scanning
                ? <div className="grid">{[1, 2, 3, 4].map(n => <div className="card skeleton" key={n}><div className="sk-line w60" /><div className="sk-line w90" /><div className="sk-line w40" /></div>)}</div>
                : filteredApps.length === 0
                  ? <div className="card empty"><p className="muted">{apps.length === 0 ? 'Belum ada hasil scan. Tekan Scan — daftar berasal dari PackageManager perangkat.' : 'Tidak ada aplikasi yang cocok dengan filter.'}</p></div>
                  : <div className="grid">{filteredApps.map(a => (
                    <div className="card app-card" key={a.package_name}>
                      <div className="row">
                        {a.icon_base64 ? <img alt="" className="app-icon" src={`data:image/png;base64,${a.icon_base64}`} /> : <span className="app-icon fallback"><AppWindow size={22} /></span>}
                        <div className="app-meta"><strong>{a.app_name}</strong><div className="dim mono">{a.package_name}</div></div>
                      </div>
                      <p className="dim">Versi {a.version_name || '—'} ({a.version_code}) · {a.is_system ? 'sistem' : 'user'}</p>
                      <div className="row wrap">
                        <button className="btn ghost small" onClick={() => { const r = call(b => b.launchApp(a.package_name, profiles.find(p => p.is_main)?.user_id ?? 0)); show(r.ok ? 'Launch dimulai' : (r.error ?? 'gagal')) }}><Play size={14} /> Launch di Main</button>
                        <button className="btn ghost small" onClick={() => { setSelApp(a.package_name); go('instances') }}>Pilih untuk instance</button>
                      </div>
                    </div>))}</div>}
            </>}

            {page === 'instances' && <>
              <h1 className="page-title">Multi Instance</h1>
              <p className="page-sub">Satu instance per package per profil Android nyata. Umumnya maks 2 (Main + Work).</p>
              <div className="card">
                <div className="form-col">
                  <select value={selApp} onChange={e => setSelApp(e.target.value)}><option value="">— aplikasi (scan dulu) —</option>{apps.map(a => <option key={a.package_name} value={a.package_name}>{a.app_name}</option>)}</select>
                  <select value={selSpace} onChange={e => setSelSpace(e.target.value)}><option value="">— space —</option>{spaces.map(s => <option key={s.id} value={s.id}>{s.name} ({s.profile_user_id === null ? 'belum diprovisioning' : `user ${s.profile_user_id}`})</option>)}</select>
                  <button className="btn" onClick={createInstance}>Buat instance</button>
                </div>
                <p className="dim">Instance di space yang berbagi profil memakai sesi yang sama dengan profil itu. Bila aplikasi belum terpasang di profil tujuan, gunakan “Pasang via Shizuku” (perlu Shizuku READY) atau pasang lewat Play Store profil tersebut.</p>
              </div>
              <button className="add-app-btn" onClick={openPicker}>
                <span className="add-app-plus"><Plus size={26} /></span>
                <span><strong>Tambah Aplikasi</strong><small>Buka pemilih aplikasi untuk space tujuan</small></span>
              </button>
              {instances.length === 0
                ? <div className="card empty"><p className="muted">Belum ada instance.</p></div>
                : <div className="app-grid">{instances.map(renderInstanceTile)}</div>}
              <p className="dim">Ketuk ikon untuk launch di profilnya. Menu di pojok ikon: launch, buat shortcut, pasang via Shizuku, hapus metadata.</p>
            </>}

            {page === 'storage' && <>
              <h1 className="page-title">Storage Manager</h1>
              <div className="card">
                {storage ? <>
                  <div className="stats two">
                    <div className="stat"><span className="stat-num">{fmtBytes(storage.total_bytes)}</span><span className="stat-label">Total</span></div>
                    <div className="stat"><span className="stat-num">{fmtBytes(storage.free_bytes)}</span><span className="stat-label">Bebas</span></div>
                  </div>
                  <p className="dim">Data Nexus sendiri: {Number(storage.nexus_app_bytes ?? -1) < 0 ? 'tidak bisa dibaca' : fmtBytes(storage.nexus_app_bytes)}</p>
                  <details><summary>Detail mentah</summary><pre>{JSON.stringify(storage, null, 2)}</pre></details>
                </> : <p className="muted">Data storage belum tersedia.</p>}
                <p className="dim">Angka dari StatFs/StorageStatsManager untuk yang bisa diakses Nexus. Nexus tidak menghapus data aplikasi lain.</p>
                <button className="btn" onClick={loadAll}>Muat ulang</button>
              </div>
            </>}

            {page === 'activity' && <>
              <h1 className="page-title">Activity</h1>
              <div className="card"><div className="form-row">
                <input placeholder="Filter aktivitas" value={activityFilter} onChange={e => setActivityFilter(e.target.value)} />
                <button className="btn" onClick={loadAll}>Muat ulang</button></div></div>
              <div className="card">
                {activity.length === 0 ? <p className="muted">Belum ada aktivitas tercatat.</p>
                  : <ul className="activity-list">{activity.map(a => (
                    <li key={a.id}><span className="badge">{a.event_type}</span><span>{a.message}</span><span className="dim">{fmtTime(a.created_at)}</span></li>))}</ul>}
              </div>
            </>}

            {page === 'security' && <>
              <h1 className="page-title">Security Center</h1>
              <div className="card"><h3><Lock size={16} /> PIN Nexus</h3>
                <p className="dim">PIN disimpan sebagai hash bersalt di SQLite Rust, tidak pernah plaintext.</p>
                <div className="form-row"><input type="password" placeholder="PIN (4–32 karakter)" value={pin} onChange={e => setPin(e.target.value)} />
                  <button className="btn" onClick={() => { if (report(call(b => b.setPin(pin)))) show('PIN diperbarui') }}>Atur PIN</button>
                  <button className="btn ghost" onClick={() => { const d = report(call<{ verified: boolean }>(b => b.verifyPin(pin))); if (d) show(d.verified ? 'PIN benar' : 'PIN salah') }}>Verifikasi</button></div></div>
              <div className="card"><h3><Fingerprint size={16} /> Biometric</h3>
                <p className="dim">Hanya aktif bila BiometricPrompt native benar-benar jalan di perangkat. Status: {diag?.biometric?.available ? 'tersedia' : 'tidak tersedia/belum terbaca'}.</p>
                <button className="btn" onClick={() => { const r = call(b => b.authenticateBiometric()); if (!r.ok) show(r.error ?? 'gagal') }}>Uji biometric</button></div>
            </>}

            {page === 'backup' && <>
              <h1 className="page-title">Backup & Restore</h1>
              <div className="card"><p className="muted">Backup ini hanya <strong>konfigurasi Nexus</strong> (spaces, pemetaan profil, metadata instance, preferensi) dengan checksum SHA-256. Bukan backup data aplikasi lain.</p>
                <div className="row wrap"><button className="btn" onClick={() => { const d = report(call<{ backup_json: string }>(b => b.exportBackup())); if (d) setBackupText(d.backup_json) }}>Export konfigurasi</button>
                  <button className="btn ghost" onClick={() => { const d = report(call<{ message: string }>(b => b.importBackup(backupText))); if (d) { show(d.message); loadAll() } }}>Import & validasi</button></div>
                <textarea rows={12} value={backupText} onChange={e => setBackupText(e.target.value)} placeholder="JSON backup konfigurasi" /></div>
            </>}

            {page === 'settings' && <>
              <h1 className="page-title">Settings</h1>
              <div className="card"><h3>Shizuku</h3>
                <p><span className={`badge ${shizuku?.ready ? 'ok' : 'warn'}`}>{shizukuStateLabel(shizuku)}</span>
                  {shizuku?.version_name ? <span className="dim"> · versi {shizuku.version_name}</span> : null}</p>
                <p className="dim">Shizuku memberi akses shell terbatas yang diizinkan user. Nexus memakainya hanya untuk <span className="mono">pm install-existing</span> ke profil tujuan saat state READY.</p>
                <div className="row wrap">
                  <button className="btn" onClick={() => { const s = report(call<ShizukuStatus>(b => b.getShizukuStatus())); if (s) { setShizuku(s); show(`State Shizuku: ${s.state}`) } }}>Cek status</button>
                  <button className="btn ghost" onClick={() => { const r = call(b => b.requestShizukuPermission()); show(r.ok ? 'Permintaan izin Shizuku dikirim' : (r.error ?? 'gagal')) }}>Minta izin Shizuku</button>
                  <button className="btn ghost" onClick={() => { const r = call(b => b.openShizuku()); show(r.ok ? 'Membuka Shizuku' : (r.error ?? 'gagal')) }}>Buka Shizuku</button>
                </div>
                <ol className="guide">
                  <li>Pasang aplikasi Shizuku dari Play Store / rilis resmi Shizuku.</li>
                  <li>Aktifkan Shizuku di aplikasinya (mis. lewat Wireless debugging sesuai panduan Shizuku).</li>
                  <li>Kembali ke sini, tekan “Minta izin Shizuku”, lalu setujui dialog Shizuku.</li>
                  <li>State menjadi READY; tombol “Pasang via Shizuku” di Instance bisa dipakai.</li>
                </ol>
              </div>
              <div className="card"><h3>Preferensi</h3>
                <p className="dim">Preferensi disimpan di SQLite Rust lewat bridge.</p>
                <button className="btn" onClick={() => { report(call(b => b.setPreference('theme', 'nexus-neon-glass'))); show('Preferensi disimpan') }}>Simpan tema NEXUS NEON GLASS</button></div>
              <div className="card"><h3>Diagnostik profil</h3>
                {profiles.length === 0 ? <p className="muted">Belum tersedia.</p> : <ul className="activity-list">{profiles.map(p => (
                  <li key={p.user_id}><span className="badge">user {p.user_id}</span><span>{p.classification_label}</span></li>))}</ul>}
                <details><summary>Diagnostik mentah</summary><pre>{diag ? JSON.stringify(diag, null, 2) : '—'}</pre></details></div>
            </>}

            {page === 'about' && <>
              <h1 className="page-title">About — NEXUS SPACE</h1>
              <div className="card">
                <div className="row"><LogoMark size={40} /><div><strong>NEXUS SPACE</strong><div className="dim">v0.2.0 · Multi Space jujur</div></div></div>
                <p>Isolasi nyata hanya lewat profil Android: profil utama + satu Managed Work Profile. Clone/Private/Dual Apps OEM hanya dideteksi bila sistem menyediakannya.</p>
                <p>Personal/Gaming/Custom adalah space logis yang berbagi data & sesi dengan profil pemetaannya — UI selalu melabeli ini.</p>
                <p>Tidak ada repackaging APK, re-sign, virtual container/hooking, spoofing perangkat/lokasi, atau bypass signature/DRM. Engine virtualisasi seperti BlackBox tidak diimplementasikan.</p>
                <p>Shortcut home screen membuka instance di profil tujuannya. Shizuku (opsional, izin user) hanya dipakai untuk install-existing ke profil tujuan.</p>
                <p>Backup hanya konfigurasi Nexus, bukan data aplikasi lain.</p>
                <p className="dim">Isolasi belum terbukti sampai tes POCO M6: provisioning Work Profile dan login berbeda Main vs Work untuk aplikasi uji yang sama.</p>
              </div>
            </>}
          </div>
        </main>
      </div>

      <nav className="bottomnav" aria-label="Navigasi utama">
        {BOTTOM.map(id => { const p = PAGES.find(x => x.id === id)!; return (
          <button key={id} className={page === id ? 'active' : ''} onClick={() => go(id)}>{p.icon}<span>{p.label}</span></button>) })}
        <button className={PAGES.find(p => p.id === page)?.group === 'lainnya' ? 'active' : ''} onClick={() => setSheetOpen(true)}><Menu size={18} /><span>Lainnya</span></button>
      </nav>

      {sheetOpen && <div className="sheet-backdrop" onClick={() => setSheetOpen(false)}>
        <div className="sheet" onClick={e => e.stopPropagation()}>
          <div className="row between"><strong>Lainnya</strong><button className="icon-btn" aria-label="Tutup" onClick={() => setSheetOpen(false)}><X size={18} /></button></div>
          {PAGES.filter(p => p.group === 'lainnya').map(p => (
            <button key={p.id} className={`sheet-item ${page === p.id ? 'active' : ''}`} onClick={() => go(p.id)}>{p.icon}<span>{p.label}</span><ChevronRight size={16} /></button>
          ))}
        </div>
      </div>}

      {pickerOpen && <div className="sheet-backdrop" onClick={() => setPickerOpen(false)}>
        <div className="picker" onClick={e => e.stopPropagation()}>
          <div className="row between"><strong>Tambah Aplikasi</strong>
            <button className="icon-btn" aria-label="Tutup pemilih" onClick={() => setPickerOpen(false)}><X size={18} /></button></div>
          <p className="dim">Centang aplikasi hasil scan, pilih space tujuan, lalu tambahkan. Instance dibuat per profil nyata space tujuan.</p>
          <select value={pickerSpace} onChange={e => setPickerSpace(e.target.value)} aria-label="Space tujuan">
            <option value="">— space tujuan —</option>
            {spaces.map(s => <option key={s.id} value={s.id}>{s.name} ({s.profile_user_id === null ? 'belum diprovisioning' : `user ${s.profile_user_id}`})</option>)}
          </select>
          {scanning
            ? <div className="app-grid picker-grid">{[1, 2, 3, 4, 5, 6].map(n => <div className="tile skeleton-tile" key={n}><div className="sk-line w60" /><div className="sk-line w90" /></div>)}</div>
            : apps.length === 0
              ? <div className="card empty"><p className="muted">Belum ada hasil scan.</p><button className="btn" onClick={scan}>Scan aplikasi</button></div>
              : <div className="app-grid picker-grid">{apps.map(a => {
                  const sel = pickerSel.includes(a.package_name)
                  return <button key={a.package_name} className={`tile picker-tile ${sel ? 'sel' : ''}`} onClick={() => togglePickerSel(a.package_name)}>
                    {a.icon_base64
                      ? <img alt="" className="tile-icon" src={`data:image/png;base64,${a.icon_base64}`} />
                      : <span className="tile-icon fallback"><AppWindow size={26} /></span>}
                    <span className="tile-label">{a.app_name}</span>
                    <span className={`check ${sel ? 'on' : ''}`}>{sel ? '✓' : ''}</span>
                  </button> })}</div>}
          <div className="picker-foot">
            <span className="dim">{pickerSel.length} dipilih</span>
            <button className="btn" onClick={confirmPicker}>Tambahkan{pickerSel.length ? ` (${pickerSel.length})` : ''}</button>
          </div>
        </div>
      </div>}

      {toast && <div className="toast" role="status">{toast}</div>}
      <span className="sr-only">{pageTitle}</span>
    </div>
  )
}

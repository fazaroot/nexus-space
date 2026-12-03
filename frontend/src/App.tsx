import { useCallback, useEffect, useState } from 'react'
import { Activity, AppWindow, Archive, Briefcase, Copy, Fingerprint, Gamepad2, HardDrive, Home, Info, Layers, Lock, Pin, Play, Plus, RefreshCw, Search, Settings, Shield, Smartphone, Trash2, User } from 'lucide-react'
import { call, hasBridge } from './bridge'

type Space = { id: string; name: string; icon: string; accent_color: string; description: string; profile_kind: string; profile_user_id: number | null; is_pinned: boolean; sort_order: number; created_at: number; last_active_at: number | null }
type AppInfo = { package_name: string; app_name: string; version_name: string; version_code: number; is_system: boolean; icon_base64?: string }
type Instance = { id: string; package_name: string; space_id: string | null; profile_user_id: number; profile_kind: string; display_name: string; status: string; created_at: number }
type Page = 'dashboard' | 'spaces' | 'apps' | 'instances' | 'storage' | 'activity' | 'security' | 'backup' | 'settings' | 'about'

const PAGES: { id: Page; label: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Home size={18} /> },
  { id: 'spaces', label: 'My Spaces', icon: <Layers size={18} /> },
  { id: 'apps', label: 'Applications', icon: <AppWindow size={18} /> },
  { id: 'instances', label: 'Multi Instance', icon: <Copy size={18} /> },
  { id: 'storage', label: 'Storage', icon: <HardDrive size={18} /> },
  { id: 'activity', label: 'Activity', icon: <Activity size={18} /> },
  { id: 'security', label: 'Security Center', icon: <Shield size={18} /> },
  { id: 'backup', label: 'Backup & Restore', icon: <Archive size={18} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={18} /> },
  { id: 'about', label: 'About', icon: <Info size={18} /> },
]

function isolationLabel(s: Space, spaces: Space[]): { text: string; cls: string } {
  if (s.profile_user_id === null) return { text: 'belum diprovisioning — profil Android belum ada', cls: 'warn' }
  const sharing = spaces.filter(x => x.profile_user_id === s.profile_user_id).length > 1
  if (sharing) return { text: `berbagi profil ${s.profile_kind} (user ${s.profile_user_id}) — sesi sama`, cls: 'warn' }
  return { text: `profil ${s.profile_kind} (user ${s.profile_user_id})`, cls: 'ok' }
}

function SpaceIcon({ icon }: { icon: string }) {
  if (icon === 'briefcase') return <Briefcase size={22} />
  if (icon === 'gamepad-2') return <Gamepad2 size={22} />
  if (icon === 'user') return <User size={22} />
  if (icon === 'home') return <Home size={22} />
  return <Layers size={22} />
}

export default function App() {
  const [page, setPage] = useState<Page>('dashboard')
  const [toast, setToast] = useState('')
  const [diag, setDiag] = useState<Record<string, unknown> | null>(null)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [apps, setApps] = useState<AppInfo[]>([])
  const [instances, setInstances] = useState<Instance[]>([])
  const [activity, setActivity] = useState<unknown[]>([])
  const [storage, setStorage] = useState<Record<string, unknown> | null>(null)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('pin')
  const [activeSpace, setActiveSpace] = useState('')
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState('MAIN')
  const [newUid, setNewUid] = useState('')
  const [pin, setPin] = useState('')
  const [backupText, setBackupText] = useState('')
  const [selApp, setSelApp] = useState('')
  const [selSpace, setSelSpace] = useState('')

  const show = (m: string) => { setToast(m); setTimeout(() => setToast(''), 4500) }
  const report = <T,>(r: { ok: boolean; data?: T; error?: string }): T | null => {
    if (!r.ok) { show(r.error ?? 'Operasi gagal'); return null }
    return (r.data ?? null) as T | null
  }

  const loadSpaces = useCallback(() => {
    const d = report(call<Space[]>(b => b.listSpaces(search, sort)))
    if (d) setSpaces(d)
  }, [search, sort])

  const loadAll = useCallback(() => {
    const d = report(call<Record<string, unknown>>(b => b.getDiagnostics()))
    if (d) setDiag(d)
    loadSpaces()
    const ins = report(call<Instance[]>(b => b.listInstances()))
    if (ins) setInstances(ins)
    const act = report(call<unknown[]>(b => b.listActivity('')))
    if (act) setActivity(act)
    const st = report(call<Record<string, unknown>>(b => b.getStorage()))
    if (st) setStorage(st)
  }, [loadSpaces])

  useEffect(() => { loadAll() }, [loadAll])
  useEffect(() => {
    window.onNexusBiometricResult = (ok, msg) => show(ok ? 'Biometric berhasil' : `Biometric gagal: ${msg}`)
  }, [])

  const bridgeOk = hasBridge()

  const scan = () => {
    const d = report(call<AppInfo[]>(b => b.scanApps()))
    if (d) { setApps(d); show(`${d.length} aplikasi terdeteksi dari PackageManager`) }
  }

  const createSpace = () => {
    const uid = newUid.trim() === '' ? null : Number(newUid)
    const d = report(call<Space>(b => b.createSpace(JSON.stringify({
      name: newName, icon: 'layers', accent_color: '#168BFF', description: '',
      profile_kind: newKind, profile_user_id: uid,
    }))))
    if (d) { show(`Space ${d.name} dibuat`); setNewName(''); loadSpaces() }
  }

  const createInstance = () => {
    const space = spaces.find(s => s.id === selSpace)
    if (!space) { show('Pilih space dulu'); return }
    if (space.profile_user_id === null) { show('Space belum diprovisioning — instance tidak bisa dibuat'); return }
    if (!selApp) { show('Pilih aplikasi dulu (scan di halaman Applications)'); return }
    const d = report(call<Instance>(b => b.createInstance(JSON.stringify({
      package_name: selApp, space_id: space.id, profile_user_id: space.profile_user_id,
      profile_kind: space.profile_kind, display_name: selApp,
    }))))
    if (d) { show('Instance metadata dibuat. Launch untuk membuka di profil nyata.'); loadAll() }
  }

  const fmtBytes = (v: unknown) => {
    const n = Number(v ?? 0)
    if (!n) return '0 B'
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let x = n
    while (x >= 1024 && i < u.length - 1) { x /= 1024; i++ }
    return `${x.toFixed(1)} ${u[i]}`
  }

  return (
    <div className="app">
      <aside className="side">
        <div className="logo" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <svg width="28" height="28" viewBox="0 0 108 108" aria-hidden="true"><circle cx="54" cy="54" r="44" fill="none" stroke="#36B6FF" strokeWidth="6" /><path d="M14 76 C30 96 78 96 94 32" fill="none" stroke="#168BFF" strokeWidth="5" strokeLinecap="round" /><path d="M40 76 L40 32 L48 32 L60 54 L60 32 L68 32 L68 76 L60 76 L48 54 L48 76 Z" fill="#65D5FF" /><circle cx="94" cy="32" r="5.5" fill="#F3F7FF" /></svg>
          <span>NEXUS SPACE</span>
        </div>
        <div className="sub">Multi Space jujur — isolasi Android nyata</div>
        <nav className="nav">{PAGES.map(p => (
          <button key={p.id} className={page === p.id ? 'active' : ''} onClick={() => setPage(p.id)}>{p.icon}{p.label}</button>
        ))}</nav>
      </aside>

      <main className="main">
        {!bridgeOk && <div className="card"><span className="badge err">bridge Android tidak tersedia</span>
          <p className="muted">Ini preview browser. Tidak ada data palsu yang ditampilkan. Pasang APK Nexus Space di Android untuk profil, aplikasi, dan space nyata.</p></div>}

        {page === 'dashboard' && <>
          <h1>Dashboard</h1><p className="muted">Space aktif: {spaces.find(s => s.id === activeSpace)?.name ?? 'belum dipilih'}</p>
          <div className="row" style={{ marginBottom: 14 }}>
            <button className="btn" onClick={loadAll}><RefreshCw size={16} /> Muat ulang</button>
            <button className="btn ghost" onClick={() => report(call(b => b.seedDefaults())) && loadSpaces()}>Buat space bawaan</button>
            <button className="btn ghost" onClick={() => { const r = call(b => b.provisionWorkProfile()); show(r.ok ? 'Intent provisioning Work Profile dimulai — ikuti layar sistem' : (r.error ?? 'gagal')) }}>Provision Work Profile</button>
          </div>
          <div className="grid">
            <div className="card"><h3>Profil Android nyata</h3>
              {diag ? <pre>{JSON.stringify((diag as { profiles?: unknown }).profiles ?? diag, null, 2)}</pre> : <p className="dim">Diagnostik belum tersedia.</p>}</div>
            <div className="card"><h3>Ringkasan</h3>
              <p>Spaces: {spaces.length} · Instance: {instances.length} · Aplikasi ter-scan: {apps.length}</p>
              <p className="dim">Umumnya maks 2 instance per aplikasi (Main + Work). Logical space tambahan berbagi sesi profil pemetaannya.</p></div>
            <div className="card"><h3>Storage</h3>{storage ? <p>Total {fmtBytes(storage.total_bytes)} · Bebas {fmtBytes(storage.free_bytes)}</p> : <p className="dim">Belum dimuat.</p>}</div>
          </div>
          <h2>Spaces</h2>
          <div className="grid">{spaces.map(s => { const iso = isolationLabel(s, spaces); return (
            <div className="card" key={s.id}><div className="row"><span style={{ color: s.accent_color }}><SpaceIcon icon={s.icon} /></span><strong>{s.name}</strong>{s.id === activeSpace && <span className="badge ok">aktif</span>}</div>
              <p><span className={`badge ${iso.cls}`}>{iso.text}</span></p><p className="dim">{s.description}</p>
              <button className="btn ghost" onClick={() => { setActiveSpace(s.id); report(call(b => b.touchSpace(s.id))) }}>Jadikan aktif</button></div>) })}
          </div>
          {spaces.length === 0 && <div className="card"><p className="muted">Belum ada space. Gunakan “Buat space bawaan” setelah bridge Android tersedia.</p></div>}
          <div className="card"><h3>Diagnostik profil (mentah)</h3><pre>{diag ? JSON.stringify(diag, null, 2) : '—'}</pre></div>
        </>}

        {page === 'spaces' && <>
          <h1>My Spaces</h1>
          <div className="card"><div className="row">
            <div style={{ flex: 2 }}><input placeholder="Cari space" value={search} onChange={e => setSearch(e.target.value)} /></div>
            <div style={{ flex: 1 }}><select value={sort} onChange={e => setSort(e.target.value)}><option value="pin">Pin & urutan</option><option value="name">Nama</option><option value="recent">Terakhir aktif</option></select></div>
            <button className="btn" onClick={loadSpaces}><Search size={16} /> Cari</button></div></div>
          <div className="card"><h3>Buat space logis</h3><div className="row">
            <input placeholder="Nama space" value={newName} onChange={e => setNewName(e.target.value)} />
            <select value={newKind} onChange={e => setNewKind(e.target.value)}><option>MAIN</option><option>MANAGED</option><option>PRIVATE</option><option>CLONE</option><option>UNKNOWN</option></select>
            <input placeholder="user_id profil (kosong = belum diprovisioning)" value={newUid} onChange={e => setNewUid(e.target.value)} />
            <button className="btn" onClick={createSpace}><Plus size={16} /> Buat</button></div>
            <p className="dim">Membuat space logis tidak membuat profil Android baru. user_id harus profil nyata dari diagnostik.</p></div>
          <div className="grid">{spaces.map(s => { const iso = isolationLabel(s, spaces); return (
            <div className="card" key={s.id}><div className="row"><span style={{ color: s.accent_color }}><SpaceIcon icon={s.icon} /></span><strong>{s.name}</strong></div>
              <p><span className={`badge ${iso.cls}`}>{iso.text}</span></p>
              <div className="row">
                <button className="btn ghost" onClick={() => { report(call(b => b.pinSpace(s.id, !s.is_pinned))); loadSpaces() }}><Pin size={14} /> {s.is_pinned ? 'Lepas pin' : 'Pin'}</button>
                <button className="btn ghost" onClick={() => { const n = prompt('Nama baru', s.name); if (n) { report(call(b => b.updateSpace(JSON.stringify({ ...s, name: n })))); loadSpaces() } }}>Rename</button>
                <button className="btn danger" onClick={() => { if (confirm(`Hapus metadata space ${s.name}? Profil Android tidak dihapus.`)) { report(call(b => b.deleteSpace(s.id))); loadSpaces() } }}><Trash2 size={14} /> Hapus</button>
              </div></div>) })}</div>
        </>}

        {page === 'apps' && <>
          <h1>Applications</h1>
          <div className="row" style={{ marginBottom: 14 }}><button className="btn" onClick={scan}><Smartphone size={16} /> Scan aplikasi terpasang</button></div>
          <div className="grid">{apps.map(a => (
            <div className="card" key={a.package_name}><div className="row">
              {a.icon_base64 ? <img alt="" width={36} height={36} src={`data:image/png;base64,${a.icon_base64}`} /> : <AppWindow size={30} />}
              <div><strong>{a.app_name}</strong><div className="dim">{a.package_name}</div></div></div>
              <p className="dim">Versi {a.version_name} ({a.version_code}) · {a.is_system ? 'sistem' : 'user'}</p>
              <button className="btn ghost" onClick={() => { const r = call(b => b.launchApp(a.package_name, 0)); show(r.ok ? 'Launch dimulai' : (r.error ?? 'gagal')) }}><Play size={14} /> Launch di Main</button>
            </div>))}</div>
          {apps.length === 0 && <div className="card"><p className="muted">Belum ada hasil scan. Tekan Scan — daftar berasal dari PackageManager perangkat.</p></div>}
        </>}

        {page === 'instances' && <>
          <h1>Multi Instance</h1>
          <div className="card"><p className="muted">Satu instance per package per profil Android nyata. Umumnya maks 2 (Main + Work). Instance di space yang berbagi profil memakai sesi yang sama dengan profil itu.</p>
            <div className="row">
              <select value={selApp} onChange={e => setSelApp(e.target.value)}><option value="">— aplikasi (scan dulu) —</option>{apps.map(a => <option key={a.package_name} value={a.package_name}>{a.app_name}</option>)}</select>
              <select value={selSpace} onChange={e => setSelSpace(e.target.value)}><option value="">— space —</option>{spaces.map(s => <option key={s.id} value={s.id}>{s.name} ({s.profile_user_id === null ? 'belum diprovisioning' : `user ${s.profile_user_id}`})</option>)}</select>
              <button className="btn" onClick={createInstance}>Buat instance</button>
            </div></div>
          <div className="grid">{instances.map(i => (
            <div className="card" key={i.id}><strong>{i.display_name}</strong>
              <p className="dim">{i.package_name} · profil {i.profile_kind} user {i.profile_user_id} · {i.status}</p>
              <div className="row">
                <button className="btn ghost" onClick={() => { const r = call(b => b.launchApp(i.package_name, i.profile_user_id)); show(r.ok ? 'Launch lintas profil dimulai' : (r.error ?? 'gagal')) }}><Play size={14} /> Launch</button>
                <button className="btn danger" onClick={() => { report(call(b => b.deleteInstance(i.id))); loadAll() }}>Hapus metadata</button>
              </div></div>))}</div>
          {instances.length === 0 && <div className="card"><p className="muted">Belum ada instance.</p></div>}
        </>}

        {page === 'storage' && <>
          <h1>Storage Manager</h1>
          <div className="card">{storage ? <><p>Total: {fmtBytes(storage.total_bytes)}</p><p>Bebas: {fmtBytes(storage.free_bytes)}</p><pre>{JSON.stringify(storage, null, 2)}</pre></> : <p className="muted">Data storage belum tersedia.</p>}
            <p className="dim">Angka dari StatFs/StorageStatsManager untuk yang bisa diakses Nexus. Nexus tidak menghapus data aplikasi lain.</p>
            <button className="btn" onClick={loadAll}>Muat ulang</button></div>
        </>}

        {page === 'activity' && <>
          <h1>Activity</h1>
          <div className="card"><button className="btn" onClick={loadAll}>Muat ulang</button>
            <pre>{activity.length ? JSON.stringify(activity, null, 2) : 'Belum ada aktivitas tercatat.'}</pre></div>
        </>}

        {page === 'security' && <>
          <h1>Security Center</h1>
          <div className="card"><h3><Lock size={16} /> PIN Nexus</h3>
            <p className="dim">PIN disimpan sebagai hash bersalt di SQLite Rust, tidak pernah plaintext.</p>
            <div className="row"><input type="password" placeholder="PIN (4–32 karakter)" value={pin} onChange={e => setPin(e.target.value)} />
              <button className="btn" onClick={() => { report(call(b => b.setPin(pin))); show('PIN diperbarui bila bridge menerima') }}>Atur PIN</button>
              <button className="btn ghost" onClick={() => { const d = report(call<{ verified: boolean }>(b => b.verifyPin(pin))); if (d) show(d.verified ? 'PIN benar' : 'PIN salah') }}>Verifikasi</button></div></div>
          <div className="card"><h3><Fingerprint size={16} /> Biometric</h3>
            <p className="dim">Hanya aktif bila BiometricPrompt native benar-benar jalan di perangkat.</p>
            <button className="btn" onClick={() => { const r = call(b => b.authenticateBiometric()); if (!r.ok) show(r.error ?? 'gagal') }}>Uji biometric</button>
            <pre>{diag ? JSON.stringify((diag as { biometric?: unknown }).biometric ?? '—', null, 2) : '—'}</pre></div>
        </>}

        {page === 'backup' && <>
          <h1>Backup & Restore</h1>
          <div className="card"><p className="muted">Backup ini hanya <strong>konfigurasi Nexus</strong> (spaces, pemetaan profil, metadata instance, preferensi) dengan checksum SHA-256. Bukan backup data aplikasi lain.</p>
            <div className="row"><button className="btn" onClick={() => { const d = report(call<{ backup_json: string }>(b => b.exportBackup())); if (d) setBackupText(d.backup_json) }}>Export konfigurasi</button>
              <button className="btn ghost" onClick={() => { const d = report(call<{ message: string }>(b => b.importBackup(backupText))); if (d) { show(d.message); loadAll() } }}>Import & validasi</button></div>
            <textarea rows={12} value={backupText} onChange={e => setBackupText(e.target.value)} placeholder="JSON backup konfigurasi" /></div>
        </>}

        {page === 'settings' && <>
          <h1>Settings</h1>
          <div className="card"><p className="muted">Preferensi disimpan di SQLite Rust lewat bridge.</p>
            <button className="btn" onClick={() => { report(call(b => b.setPreference('theme', 'nexus-neon-glass'))); show('Preferensi disimpan') }}>Simpan tema NEXUS NEON GLASS</button>
            <pre>{diag ? JSON.stringify(diag, null, 2) : '—'}</pre></div>
        </>}

        {page === 'about' && <>
          <h1>About — NEXUS SPACE</h1>
          <div className="card">
            <p>Multi Space jujur: isolasi nyata hanya lewat profil Android (Main + satu Managed Work Profile; Clone/Private/OEM hanya dideteksi bila sistem menyediakannya).</p>
            <p>Personal/Gaming/Custom adalah space logis yang berbagi data & sesi dengan profil pemetaannya — UI selalu melabeli ini.</p>
            <p>Tidak ada repackaging APK, re-sign, virtual container, atau bypass signature/DRM. Backup hanya konfigurasi Nexus.</p>
            <p className="dim">Isolasi belum terbukti sampai tes POCO M6: provisioning Work Profile dan login berbeda Main vs Work untuk aplikasi uji yang sama.</p>
          </div>
        </>}
      </main>

      <nav className="bottomnav">{PAGES.map(p => (
        <button key={p.id} className={page === p.id ? 'active' : ''} onClick={() => setPage(p.id)}>{p.label}</button>
      ))}</nav>
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

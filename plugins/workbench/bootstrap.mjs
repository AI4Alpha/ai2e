#!/usr/bin/env node
// 一步链接全部 Workbench 组件并迁移为原生组合包，并补装缺失的默认第三方插件；带补丁的 Web 固定基线仅显式选择时安装。
// 凭据不改动。管理在 DSH 插件 Workbench 详情。
// 子进程用参数数组、不经 shell，带超时与输出上限；改 package.json 前备份；不读取、不写入任何凭据。
//   node plugins/workbench/bootstrap.mjs [--dry-run] [--uninstall] [--profile desktop] [--dsh-home <目录>] [--pnpm <路径>]
//   node plugins/workbench/bootstrap.mjs --reload <插件目录名,...>   开发用：从插件列表去掉再加回，让 DSH 重新加载
import fs from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { discoverPlugins } from './lib/catalog.js'
import { buildComponents } from './lib/components.js'
import { compositionPlan, migratedPatch, misplacedTargets, readPatch, savePatch, selfIndex, staleLegacyDeps, writeManifest } from './lib/composition.js'
import { seedLayout } from './lib/organizer.js'
import { thirdPartyPlan, checkThirdParty, patchSnapshot, assertPatchScope, defaultPlan, checkDefaults } from './lib/third-party.js'
import { processPatches } from './lib/maintenance.js'
import { backupBeside, dshHomeOf, findPnpm, pluginState, ProfileError, readProfile, runPnpm, writeBundles } from './lib/profile.js'

export const SELF = '@dsh-local/workbench'

export const USAGE = [
  '用法：node plugins/workbench/bootstrap.mjs [选项]',
  '  （无选项）            把 Workbench 插件链接并登记到 profile；一步链接全部组件，在 DSH 插件 Workbench 详情管理；并补装缺失的默认第三方插件',
  '  --dry-run             只列出将做的改动，不修改任何文件',
  '  --uninstall           从 profile 移除 Workbench 插件（停止整组组件，保留数据和配置）',
  '  --reload <列表>       开发用：从插件列表去掉、等待、按原位置加回，让 DSH 重新加载这些插件（目录名或包名）',
  '  --reload-wait <秒>    --reload 去掉与加回之间的等待（默认 3）',
  '  --skip-default-third-party  不补装默认第三方插件（清单见 third-party-baseline.json；已装的任何版本本来就不动）',
  '  --with-third-party    显式 --profile web 时安装缺失的固定第三方基线；已有版本不升级/降级',
  '  --with-toolbox        另选工具箱 1.12.0（须同时 --with-third-party；不应用工具箱补丁）',
  '  --apply-third-party-patches  另选应用五个必需包的版本/哈希守卫补丁（须 --with-third-party）',
  '  --profile <名称>      目标 profile（默认 desktop）',
  '  --dsh-home <目录>     DSH 数据目录（默认 $DSH_HOME，未设置时 ~/.dsh）',
  '  --pnpm <路径>         指定 pnpm（可执行文件，或用当前 node 运行的 pnpm.mjs / pnpm.cjs）',
  '  -h, --help            显示本帮助',
].join('\n')

export class UsageError extends Error {}

// 第三方插件的标签顺序由 workbench-patches 的按版本补丁写入；版本对不上或没应用，顺序就回到上游默认。
// 门禁：只读核对 profile 里已安装的第三方插件，逐个说明哪个插件、哪个版本缺补丁或未应用。
const PATCH_PROBLEMS = {
  'version-mismatch': (r) => '版本 ' + r.installed + ' 没有对应补丁',
  pending: () => '补丁未应用',
  partial: () => '补丁只应用了一部分',
  conflict: () => '文件与已知版本不符',
  failed: () => '补丁核对失败',
}
export function patchGate(profileDir, io = {}) {
  const rows = (io.patchRows || ((dir) => processPatches({ roots: [dir], mode: 'check' })))(profileDir)
  return rows.filter((r) => PATCH_PROBLEMS[r.state]).map((r) => r.pkg + '（' + r.title + '）：' + PATCH_PROBLEMS[r.state](r))
}

export function parseArgs(argv) {
  const o = { profile: 'desktop', dshHome: null, dryRun: false, uninstall: false, reload: null, reloadWait: 3, pnpm: null, help: false, thirdParty: false, toolbox: false, applyPatches: false, defaults: true }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1
    const key = eq > 0 ? raw.slice(0, eq) : raw
    if (eq > 0 && ['--with-third-party', '--with-toolbox', '--apply-third-party-patches'].includes(key) || eq > 0 && key === '--skip-default-third-party') throw new UsageError(key + ' 不接受值；请仅在明确选择时传入该选项')
    const value = () => {
      if (eq > 0) return raw.slice(eq + 1)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) throw new UsageError(key + ' 需要一个值')
      i++
      return next
    }
    switch (key) {
      case '--profile': o.profile = value(); break
      case '--dsh-home': o.dshHome = value(); break
      case '--dry-run': o.dryRun = true; break
      case '--with-third-party': o.thirdParty = true; break
      case '--with-toolbox': o.toolbox = true; break
      case '--skip-default-third-party': o.defaults = false; break
      case '--apply-third-party-patches': o.applyPatches = true; break
      case '--uninstall': o.uninstall = true; break
      case '--reload': o.reload = value().split(',').map((s) => s.trim()).filter(Boolean); break
      case '--reload-wait': o.reloadWait = Number(value()); break
      case '--pnpm': o.pnpm = value(); break
      case '-h': case '--help': o.help = true; break
      default: throw new UsageError('未知参数 ' + raw)
    }
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(o.profile)) throw new UsageError('profile 名称只能包含字母、数字、. _ -：' + o.profile)
  if (o.uninstall && o.reload) throw new UsageError('--uninstall 与 --reload 不能同时使用')
  if (o.reload && !o.reload.length) throw new UsageError('--reload 需要至少一个插件')
  if (!Number.isFinite(o.reloadWait) || o.reloadWait < 0 || o.reloadWait > 120) throw new UsageError('--reload-wait 应为 0–120 秒')
  if ((o.toolbox || o.applyPatches) && !o.thirdParty) throw new UsageError('第三方附加选项需要 --with-third-party')
  if (o.thirdParty && (o.profile !== 'web' || !argv.some(a => a === '--profile' || a === '--profile=web') || o.uninstall || o.reload)) throw new UsageError('--with-third-party 只接受显式 --profile web 安装，不支持卸载或重载')
  return o
}


export async function run(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s + '\n'))
  const err = io.err || ((s) => process.stderr.write(s + '\n'))
  const env = io.env || process.env
  const sleep = io.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
  let opts, backups = [], profileDir, links = [], addedPackages = [], patchFiles = [], reusedPackages = []
  const executePnpm = io.runPnpm || runPnpm
  try {
    opts = parseArgs(argv)
    if (opts.help) { out(USAGE); return 0 }
    const dshHome = dshHomeOf(opts.dshHome, env)
    profileDir = join(dshHome, 'profiles', opts.profile)
    if (!fs.existsSync(join(profileDir, 'package.json'))) throw new ProfileError('找不到 profile：' + profileDir)
    const plugins = discoverPlugins().filter((p) => p.inCatalog), profile = readProfile(profileDir)
    const self = plugins.find((p) => p.name === SELF)
    const built = fs.readFileSync(join(self.dir, 'components.patch.yml'), 'utf8')
    if (built !== buildComponents(plugins)) {
      const changed = plugins.filter((p) => !p.self && !built.includes(buildComponents([p]).split('\n').slice(1).join('\n').trim())).map((p) => p.id)
      throw new ProfileError('聚合组件清单待重建：' + (changed.join('、') || '组件顺序或清单已变化') + '。运行 node plugins/workbench/build.mjs。')
    }
    out('Workbench · profile ' + opts.profile + (opts.dryRun ? '\n预览模式（--dry-run）：不修改任何文件。' : ''))
    const backup = () => {
      if (!backups.length) {
        backups = backupBeside(profileDir, (io.now || (() => new Date()))())
        out('已备份清单、锁文件与 profile patch（权限 600）；路径：' + backups.join('、'))
      }
    }
    const pnpm = () => {
      const found = findPnpm({ explicit: opts.pnpm, env, dshHome, ...(io.appResources ? { appResources: io.appResources } : {}) })
      if (!found) throw new ProfileError('找不到 pnpm：请安装 DSH 或通过 --pnpm 指定。')
      out('pnpm：' + found.source)
      return found
    }
    // 安装成功后的补丁门禁：有问题则列出并以失败状态退出，其余结果不变。
    const finish = () => {
      const seeded = (io.seedLayout || seedLayout)(dshHome, { dryRun: opts.dryRun })
      if (seeded !== 'exists') out('布局整理器默认布局：' + (seeded === 'created' ? '已预置到 ' : '将预置到 ') + 'storages/dsh-sidebar-organizer/layout.json（已有布局不会被覆盖）。')
      const problems = patchGate(profileDir, io)
      if (!problems.length) return 0
      err('第三方补丁未就绪，标签顺序会回到上游默认：\n' + problems.map((p) => '  - ' + p).join('\n') + '\n运行 node plugins/workbench-patches/maintenance/apply.mjs --profile ' + opts.profile + '（版本没有对应补丁时，需先在 workbench-patches/maintenance 增加该版本的补丁与哈希）。')
      return 1
    }
    const own = new Set(plugins.flatMap((p) => [p.name, ...(p.legacyNames || [])]))
    if (opts.reload) {
      for (const id of opts.reload) if (!plugins.some((p) => p.id === id || p.name === id)) throw new UsageError('本仓库没有插件 ' + id)
      if (!profile.bundles.includes(SELF) || profile.json.dsh.profile.workbenchComposition !== 1) throw new ProfileError('请先运行 bootstrap 完成聚合安装。')
      out('重新加载整个 Workbench 组合包；不改变组件开关，不重新插入子包。')
      if (opts.dryRun) return 0
      backup()
      writeBundles(profileDir, (b) => b.filter((n) => n !== SELF))
      await sleep(opts.reloadWait * 1000)
      writeBundles(profileDir, (b) => { b.splice(selfIndex(b, plugins, profile.bundles.indexOf(SELF)), 0, SELF); return b })
      out('已恢复组合包选择；无 HMR 时需重启 DSH。')
      return 0
    }
    if (opts.uninstall) {
      const s = pluginState(profileDir, profile, self)
      if (s.spec && !s.specMatches) { out('Workbench 不是本仓库的链接，未处理。'); return 0 }
      const selected = profile.bundles.some((n) => own.has(n))
      if (!selected && !s.spec) { out('未安装，无改动。'); return 0 }
      out('移除 Workbench 组合包选择和本包链接，停止整组；组件依赖、数据、配置、凭据与第三方补丁保留。')
      if (opts.dryRun) return 0
      backup()
      writeBundles(profileDir, (b) => b.filter((n) => !own.has(n)))
      if (s.spec) {
        const r = await executePnpm(pnpm(), ['remove', SELF], profileDir, { env })
        if (!r.ok) throw new ProfileError('pnpm remove 失败；详见本地包管理器。')
      }
      return 0
    }
    // Validate all existing third-party versions and known hashes before any profile write.
    const third = opts.thirdParty ? thirdPartyPlan(profileDir, profile, { toolbox: opts.toolbox }) : null
    const patches = io.processPatches || processPatches
    if (third) {
      const existingRows = checkThirdParty(profileDir, third, { allowMissing: true, patches })
      if (opts.applyPatches) assertPatchScope(profileDir, third.entries.filter(e => existingRows.some(r => r.pkg === e.pkg && r.state === 'pending')))
      out('第三方固定基线：复用 ' + third.reuse.length + '；将安装 ' + (third.missing.map(p => p.name + '@' + p.version).join('、') || '无') + '。已有依赖声明、选择与禁用覆盖保持。')
    }
    const defaults = opts.defaults ? defaultPlan(profileDir, profile, { exclude: third ? third.packages.map(p => p.name) : [] }) : null
    if (defaults) out('默认第三方插件：已装 ' + defaults.reuse.length + '（不改动）；将安装 ' + (defaults.missing.map(p => p.name + '@' + p.version).join('、') || '无') + (defaults.skipped.length ? '；未处理 ' + defaults.skipped.map(s => s.name + '（' + s.reason + '）').join('、') : '') + '。')
    const plan = compositionPlan(profile, plugins)
    const misplaced = misplacedTargets(profile.bundles, plugins)
    if (misplaced.length) out('组合包顺序：' + misplaced.join('、') + ' 排在 Workbench 之后（多半是更新后被重新加到末尾），组件对它的覆盖不会生效；将把 Workbench 移到它后面，之后需重启 DSH。')
    if (third) plan.bundles.push(...third.bundles)
    if (defaults?.bundles.length) { plan.bundles.push(...defaults.bundles.filter(n => !plan.bundles.includes(n))); plan.changed = true }
    const originalPatch = readPatch(profileDir)
    const nextPatch = migratedPatch(originalPatch, plan)
    const toLink = plugins.filter((p) => { const s = pluginState(profileDir, profile, p); return !s.specMatches || !s.linked })
    out('组件：' + plugins.length + ' 包 / ' + plugins.flatMap((p) => componentRowsForCount(p)).length + ' 行；仅选择 Workbench。')
    out('待链接：' + (toLink.map((p) => p.id).join('、') || '无'))
    out('迁移开关：保留旧禁用行 ' + plan.after.length + '，保留已选可选行 ' + plan.before.length + '；原有覆盖保留。')
    // Renamed components: the old package's link points at a directory that no longer exists.
    const stale = staleLegacyDeps(profileDir, profile, plugins)
    if (stale.length) out('已改名组件的旧链接将移除：' + stale.join('、'))
    if (!third && !defaults?.args.length && !plan.changed && !toLink.length && !stale.length && nextPatch === originalPatch) { out('无改动：Workbench 已安装。'); return finish() }
    if (opts.dryRun) { out('预览结束；去掉 --dry-run 执行。'); return third ? 0 : finish() }
    const addArgs = [...toLink.map(p => 'link:' + p.dir), ...(third?.args || []), ...(defaults?.args || [])]
    const invocation = addArgs.length ? pnpm() : null
    if (third && !plan.changed && !addArgs.length && !stale.length && nextPatch === originalPatch && (!opts.applyPatches || checkThirdParty(profileDir, third, { patches }).every(r => r.state === 'applied'))) {
      out('第三方包固定版本无改动；补丁状态单独核对。')
      return finish()
    }
    links = toLink.map((p) => {
      const path = join(profileDir, 'node_modules', p.name)
      let target = null, existed = false
      try { const stat = fs.lstatSync(path); existed = true; if (stat.isSymbolicLink()) target = fs.readlinkSync(path) } catch {}
      return { path, target, existed }
    })
    addedPackages = [...(third?.missing || []), ...(defaults?.missing || [])].map(p => join(profileDir, 'node_modules', p.name))
    reusedPackages = (third?.reuse || []).map(p => {
      const path = join(profileDir, 'node_modules', p.name), stat = fs.lstatSync(path)
      return { path, target: stat.isSymbolicLink() ? fs.readlinkSync(path) : null, manifest: fs.readFileSync(join(path, 'package.json')) }
    })
    backup()
    // 不替用户批准第三方构建脚本：未批准的脚本不运行，也不让它阻断安装。
    const registry = Boolean(third?.args.length || defaults?.args.length)
    if (registry) out('第三方包的构建脚本不会自动批准；需要时在 profile 目录运行 pnpm approve-builds（如 dsh-office-kit、ssh2）。')
    if (stale.length) (io.writeManifest || writeManifest)(profileDir, (pkg) => { for (const name of stale) delete pkg.dependencies[name] })
    if (addArgs.length) {
      const r = await executePnpm(invocation, ['add', ...(third || registry ? ['--save-exact'] : []), ...(registry ? ['--config.strict-dep-builds=false'] : []), ...addArgs], profileDir, { env })
      if (!r.ok) throw new ProfileError('pnpm add 失败；未输出包管理器内容。')
    } else if (stale.length) {
      const r = await executePnpm(pnpm(), ['install'], profileDir, { env })
      if (!r.ok) throw new ProfileError('pnpm install 失败；未输出包管理器内容。')
    }
    if (third) {
      const linkedThird = readProfile(profileDir)
      if (third.missing.some(p => linkedThird.deps[p.name] !== p.source.spec)) throw new ProfileError('新增第三方依赖未精确固定到基线；未就绪。')
      if (third.reuse.some(p => linkedThird.deps[p.name] !== profile.deps[p.name])) throw new ProfileError('已有第三方依赖声明被包管理器改变。')
      const rows = checkThirdParty(profileDir, third, { patches })
      if (opts.applyPatches && rows.some(r => r.state === 'pending')) {
        const pending = third.entries.filter(e => rows.some(r => r.pkg === e.pkg && r.state === 'pending'))
        assertPatchScope(profileDir, pending)
        patchFiles = patchSnapshot(profileDir, pending)
        const applied = patches({ roots: [profileDir], entries: pending, mode: 'apply' })
        if (applied.length !== pending.length || applied.some(r => !['applied', 'done'].includes(r.state))) throw new ProfileError('第三方补丁应用失败。')
        if (checkThirdParty(profileDir, third, { patches }).some(r => r.state !== 'applied')) throw new ProfileError('第三方补丁核对失败。')
      }
    }
    const linked = readProfile(profileDir)
    if (defaults) checkDefaults(profileDir, defaults, linked.deps)
    if (plugins.some((p) => { const s = pluginState(profileDir, linked, p); return !s.specMatches || !s.linked })) throw new ProfileError('组件链接核对失败，未启用聚合。')
    // Patch first, marker last: failed commits restore all three files below.
    if (nextPatch !== originalPatch) savePatch(profileDir, nextPatch)
    ;(io.writeManifest || writeManifest)(profileDir, (pkg) => { pkg.dsh.profile.bundles = plan.bundles; pkg.dsh.profile.workbenchComposition = 1 })
    out(third ? 'Workbench 组件与第三方包安装完成；补丁状态另行核对（未请求应用补丁时可能仍未就绪）。' : '完成：在 DSH「插件 → Workbench → 包含的组件」启停组件；Workbench 不占左侧栏。')
    return finish()
  } catch (error) {
    if (backups.length) {
      const failures = new Set()
      const restore = (role, fn) => { try { fn() } catch { failures.add(role) } }
      for (const file of patchFiles) restore('第三方补丁文件', () => {
        ;(io.restorePatchFile || fs.writeFileSync)(file.path, file.bytes)
        if (!fs.readFileSync(file.path).equals(file.bytes)) throw Error('restore')
      })
      // These entries were absent at preflight; never remove reused packages. pnpm store/cache stays untouched.
      for (const path of addedPackages) restore('新增第三方包链接', () => fs.rmSync(path, { recursive: true, force: true }))
      for (const pkg of reusedPackages) restore('复用第三方包链接（需人工 pnpm install 核对）', () => {
        if (pkg.target) {
          let stat
          try { stat = fs.lstatSync(pkg.path) } catch (error) { if (error.code !== 'ENOENT') throw error }
          if (stat?.isSymbolicLink()) fs.unlinkSync(pkg.path)
          else if (stat) throw Error('replaced-directory')
          fs.symlinkSync(pkg.target, pkg.path)
        }
        if (!fs.readFileSync(join(pkg.path, 'package.json')).equals(pkg.manifest)) throw Error('reused-package-changed')
      })
      for (const name of ['package.json', 'pnpm-lock.yaml', 'cordis.patch.yml']) restore(name, () => {
        const saved = backups.find(p => p.startsWith(join(profileDir, name) + '.bak-'))
        const dest = join(profileDir, name)
        if (saved) { fs.copyFileSync(saved, dest); fs.chmodSync(dest, 0o600) }
        else if (fs.existsSync(dest)) fs.unlinkSync(dest)
      })
      for (const link of links) restore('Workbench 组件链接', () => {
        // Only restore symlink entries owned by this operation; never delete an existing package directory.
        let stat
        try { stat = fs.lstatSync(link.path) } catch (error) { if (error.code !== 'ENOENT') throw error }
        if (stat?.isSymbolicLink()) fs.unlinkSync(link.path)
        if (link.target && !fs.existsSync(link.path)) { fs.mkdirSync(join(link.path, '..'), { recursive: true }); fs.symlinkSync(link.target, link.path) }
      })
      err(failures.size
        ? '失败，回滚未完整完成：' + [...failures].join('、') + '。其余恢复步骤已尝试；备份保留，需人工核对。'
        : '失败，已恢复 profile 清单、锁文件与 patch；本次第三方补丁文件已恢复。备份保留，可复制回原文件后运行 pnpm install 回滚链接。')
    }
    // Never echo arbitrary profile/parser/package-manager values (they can contain secrets).
    err(error instanceof UsageError || error instanceof ProfileError ? error.message : '操作失败；未输出可能包含私密配置的诊断。')
    return error instanceof UsageError ? 2 : 1
  }
}
import { componentRows as componentRowsForCount } from './lib/components.js'
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await run(process.argv.slice(2))

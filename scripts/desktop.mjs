import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, delimiter, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] ?? 'dev';
if (!['dev', 'build', 'check', 'repair'].includes(mode)) throw new Error('支持 dev、build、check 或 repair');
const env = { ...process.env };
// Windows treats Path/PATH as one variable, but a copied JS object does not.
// Normalize before adding tools so child processes retain npm and system DLL paths.
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
const inheritedPath = pathKey ? env[pathKey] : '';
if (process.platform === 'win32') {
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
}
env.PATH = `${dirname(process.execPath)}${delimiter}${inheritedPath ?? ''}`;
const exe = process.platform === 'win32' ? '.exe' : '';
if (spawnSync(`cargo${exe}`, ['--version'], { env, windowsHide: true }).error) {
  const toolchains = join(homedir(), '.rustup', 'toolchains');
  const dirs = existsSync(toolchains) ? readdirSync(toolchains).sort().reverse() : [];
  const bin = dirs.map(dir => join(toolchains, dir, 'bin')).find(dir => existsSync(join(dir, `cargo${exe}`)));
  if (!bin) throw new Error('未找到 Rust 工具链，请先安装 Rust stable 和系统构建工具。');
  env.PATH = `${bin}${delimiter}${env.PATH ?? ''}`;
}
const venv = process.platform === 'win32' ? join(root, '.venv', 'Scripts', 'python.exe') : join(root, '.venv', 'bin', 'python');
env.LOOKWECHAT_PYTHON ??= existsSync(venv) ? venv : 'python';
const rust = spawnSync(`rustc${exe}`, ['-vV'], { env, encoding: 'utf8', windowsHide: true });
if (rust.status !== 0) throw new Error('Rust 编译器无法运行，请检查工具链。');
const target = rust.stdout.match(/^host: (.+)$/m)?.[1].trim();
if (!target) throw new Error('无法识别 Rust 目标平台');
if (mode === 'repair') {
  const metadata = spawnSync(`cargo${exe}`, ['metadata', '--no-deps', '--format-version', '1'], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  if (metadata.status !== 0) throw new Error('无法确认 Cargo 构建目录，未清理缓存。');
  const buildDir = resolve(JSON.parse(metadata.stdout).target_directory);
  if (buildDir !== join(root, 'target')) throw new Error('修复仅支持项目内 target 目录；自定义构建目录请单独处理。');
  process.stdout.write('重新生成 Tauri 构建缓存（应用数据库和媒体缓存不受影响）。\n');
  const clean = spawnSync(`cargo${exe}`, ['clean', '-p', 'tauri', '-p', 'tauri-plugin-dialog', '-p', 'tauri-plugin-fs', '-p', 'tauri-plugin-opener', '-p', 'lookwechat-desktop'], { cwd: root, env, stdio: 'inherit', windowsHide: true });
  if (clean.status !== 0) process.exit(clean.status ?? 1);
}
if (mode === 'build' || !existsSync(join(root, 'src-tauri', 'binaries', '_internal')) || !existsSync(join(root, 'src-tauri', 'binaries', `lookwechat-collector-${target}${exe}`))) {
  const build = spawnSync(env.LOOKWECHAT_PYTHON, [join(root, 'scripts', 'build_collector.py')], { cwd: root, env, stdio: 'inherit', windowsHide: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
if (mode === 'check' || mode === 'repair') {
  const check = spawnSync(`cargo${exe}`, ['check', '-p', 'lookwechat-desktop'], { cwd: root, env, stdio: 'inherit', windowsHide: true });
  process.exit(check.status ?? 1);
}
const cliRoot = join(root, 'node_modules', '@tauri-apps', 'cli');
const pkg = JSON.parse(readFileSync(join(cliRoot, 'package.json'), 'utf8'));
const binary = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.tauri;
const child = spawn(process.execPath, [join(cliRoot, binary), mode, ...process.argv.slice(3)], {
  cwd: root, env, stdio: 'inherit', windowsHide: true,
});
child.on('error', error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
process.on('SIGINT', () => child.kill('SIGINT'));

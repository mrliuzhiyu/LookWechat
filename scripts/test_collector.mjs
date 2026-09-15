import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const local = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = process.env.LOOKWECHAT_PYTHON || (existsSync(local) ? local : 'python');
const result = spawnSync(python, ['-m', 'unittest', 'discover', '-s', 'collector/tests', '-v'], { stdio: 'inherit', windowsHide: true });
process.exit(result.status ?? 1);

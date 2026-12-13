import { type Buffer } from 'node:buffer';
import path from 'node:path';
import process from 'node:process';
import { exec as origExec } from '@actions/exec';
import { type Os } from './system.js';

export type Env = Record<string, string>;

interface Options {
    readonly cwd?: string;
    readonly env?: Env;
}

// Avoid leaking $INPUT_* variables to subprocess
//   ref: https://github.com/actions/toolkit/issues/309
function getEnv(base?: Env): Env {
    const ret: Env = base ?? {};
    for (const key of Object.keys(process.env)) {
        if (!key.startsWith('INPUT_')) {
            const v = process.env[key];
            if (v !== undefined) {
                ret[key] = v;
            }
        }
    }
    return ret;
}

export async function exec(cmd: string, args: string[], opts?: Options): Promise<string> {
    const res = {
        stdout: '',
        stderr: '',
    };

    const execOpts = {
        cwd: opts?.cwd,
        env: getEnv(opts?.env),
        listeners: {
            stdout(data: Buffer): void {
                res.stdout += data.toString();
            },
            stderr(data: Buffer): void {
                res.stderr += data.toString();
            },
        },
        ignoreReturnCode: true, // Check exit status by myself for better error message
    };

    const code = await origExec(cmd, args, execOpts);

    if (code === 0) {
        return res.stdout;
    } else {
        const stderr = res.stderr.replace(/\r?\n/g, ' ');
        throw new Error(`Command '${cmd} ${args.join(' ')}' exited non-zero status ${code}: ${stderr}`);
    }
}

const IS_DEBUG = !!process.env['RUNNER_DEBUG'];

export async function unzip(file: string, cwd: string, os: Os): Promise<void> {
    if (os === 'windows') {
        // `unzip` is not available on Windows runner after image `20261207.335.1` was deployed.
        // Windows ships bsdtar as `tar.exe`, which can extract zip archives. Use the absolute path
        // because `tar` in `$PATH` to ensure that we use the standard `tar` command. (#84)
        const tar = path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe');
        // Suppress large output on unarchiving assets when RUNNER_DEBUG is not set (#25)
        const args = IS_DEBUG ? ['-xvf', file] : ['-xf', file];
        await exec(tar, args, { cwd });
    } else {
        // Suppress large output on unarchiving assets when RUNNER_DEBUG is not set (#25)
        const args = IS_DEBUG ? [file] : ['-q', file];
        await exec('unzip', args, { cwd });
    }
}

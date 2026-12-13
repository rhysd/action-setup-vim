import { homedir } from 'node:os';
import * as path from 'node:path';
import fs from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import fetch from 'node-fetch';
import * as core from '@actions/core';
import * as io from '@actions/io';
import { split as shlexSplit } from 'shlex';
import { exec, unzip, Env } from './shell.js';
import { TmpDir, type Os, type Arch, ensureError, getSystemHttpsProxyAgent } from './system.js';
import type { Installed, ExeName } from './install.js';

function exeName(os: Os): ExeName {
    return os === 'windows' ? 'vim.exe' : 'vim';
}

export function versionIsOlderThan(version: string, vmajor: number, vminor: number, vpatch: number): boolean {
    // Note: Patch version may not exist on v7 or earlier
    const majorStr = version.match(/^v(\d+)\./)?.[1];
    if (!majorStr) {
        return false; // Invalid case. Should be unreachable
    }
    const major = parseInt(majorStr, 10);

    if (major !== vmajor) {
        return major < vmajor;
    }

    const m = version.match(/\.(\d+)\.(\d{4})$/); // Extract minor and patch versions
    if (!m) {
        return false; // Invalid case. Should be unreachable
    }

    const minor = parseInt(m[1], 10);
    if (minor !== vminor) {
        return minor < vminor;
    }

    const patch = parseInt(m[2], 10);
    return patch < vpatch;
}

async function getXcode11DevDir(): Promise<string | null> {
    // Xcode10~12 are available at this point:
    // https://github.com/actions/virtual-environments/blob/main/images/macos/macos-10.15-Readme.md#xcode
    const dir = process.env['XCODE_11_DEVELOPER_DIR'] || '/Applications/Xcode_11.7.app/Contents/Developer';
    try {
        await fs.access(dir);
        return dir;
    } catch {
        return null;
    }
}

async function ensureNcursesAptPackage(): Promise<void> {
    // ubuntu-slim lacks the terminal library required by Vim's configure script.
    try {
        await fs.access('/usr/include/ncurses.h');
    } catch (err) {
        if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
            throw err;
        }
        core.debug('Installing missing ncurses library via apt');
        await exec('sudo', ['apt-get', 'update', '-y', '-q']);
        await exec('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', '-q', 'libncurses-dev']);
    }
}

// Only available on macOS or Linux. Passing null to `version` means install HEAD
export async function buildVim(version: string, os: Os, configureArgs: string | null): Promise<Installed> {
    assert.notEqual(version, 'stable');
    const installDir = path.join(homedir(), `vim-${version}`);
    core.debug(`Building and installing Vim to ${installDir} (version=${version ?? 'HEAD'})`);
    const tmpDir = await TmpDir.create();
    const dir = path.join(tmpDir.path, 'vim');

    try {
        {
            const args = ['clone', '--depth=1', '--single-branch'];
            if (version === 'nightly') {
                args.push('--no-tags');
            } else {
                args.push('--branch', version);
            }
            args.push('https://github.com/vim/vim', dir);

            await exec('git', args);
        }

        const env: Env = {};
        if (os === 'linux') {
            await ensureNcursesAptPackage();
        } else if (os === 'macos' && versionIsOlderThan(version, 8, 2, 1119)) {
            const dir = await getXcode11DevDir();
            if (dir !== null) {
                // Vim before v8.2.1119 cannot be built with Xcode 12 or later. It requires Xcode 11.
                //   ref: https://github.com/vim/vim/commit/5289783e0b07cfc3f92ee933261ca4c4acdca007
                // By setting $DEVELOPER_DIR environment variable, Xcode11 is used to build Vim.
                //   ref: https://www.jessesquires.com/blog/2020/01/06/selecting-an-xcode-version-on-github-ci/
                // Note that xcode-select command is not available since it changes Xcode version in system global.
                env['DEVELOPER_DIR'] = dir;
                core.debug(
                    `Building Vim older than 8.2.1119 on macOS with Xcode11 at ${dir} instead of the latest Xcode`,
                );
            } else {
                core.warning(
                    `Building Vim older than 8.2.1119 on macOS needs Xcode11 but proper Xcode is not found at ${dir}. Using the latest Xcode as fallback. If you're using macos-latest or macos-12 runner and see some build error, try macos-11 runner`,
                );
            }
        }

        const opts = { cwd: dir, env };
        {
            const args = [`--prefix=${installDir}`];
            if (configureArgs === null) {
                args.push('--with-features=huge', '--enable-fail-if-missing');
            } else {
                args.push(...shlexSplit(configureArgs));
            }
            try {
                await exec('./configure', args, opts);
            } catch (err) {
                if (os === 'macos' && versionIsOlderThan(version, 8, 2, 5135)) {
                    core.warning(
                        'This version of Vim has a bug where ./configure cannot find a terminal library correctly. See the following issue for more details: https://github.com/rhysd/action-setup-vim/issues/38',
                    );
                }
                throw err;
            }
        }
        await exec('make', ['-j'], opts);
        await exec('make', ['install'], opts);
        core.debug(`Built and installed Vim to ${installDir} (version=${version})`);
    } finally {
        await tmpDir.cleanup();
    }

    return {
        executable: exeName(os),
        binDir: path.join(installDir, 'bin'),
        vimDir: path.join(installDir, 'share', 'vim'),
    };
}

// See `:help $VIMRUNTIME` for the detail of rules of Vim runtime directory
export async function getRuntimeDirInVimDir(dir: string): Promise<string> {
    // Search root Vim directory such as 'vim82' in unarchived directory
    let entries;
    try {
        entries = await fs.readdir(dir);
    } catch (e) {
        const err = ensureError(e);
        throw new Error(`Could not read $VIMDIR directory to detect vim executable: ${err}`, { cause: e });
    }
    const re = /^vim\d+$/;
    for (const entry of entries) {
        if (re.test(entry)) {
            const p = path.join(dir, entry);
            const s = await fs.stat(p);
            if (s.isDirectory()) {
                return p;
            }
        } else if (entry === 'runtime') {
            return path.join(dir, entry);
        }
    }
    throw new Error(
        `Vim directory such as 'vim82' or 'runtime' was not found in ${JSON.stringify(entries)} in unarchived directory '${dir}'`,
    );
}

export async function detectLatestWindowsReleaseTag(): Promise<string> {
    const url = 'https://github.com/vim/vim-win32-installer/releases/latest';
    try {
        const res = await fetch(url, {
            method: 'HEAD',
            redirect: 'manual',
            agent: getSystemHttpsProxyAgent(url),
        });

        if (res.status !== 302) {
            throw new Error(`Expected status 302 (Redirect) but got ${res.status} (${res.statusText})`);
        }

        const location = res.headers.get('location');
        if (!location) {
            throw new Error(`'Location' header is not included in a response: ${JSON.stringify(res.headers.raw())}`);
        }

        const m = location.match(/\/releases\/tag\/(.+)$/);
        if (m === null) {
            throw new Error(`Unexpected redirect to ${location}. Redirected URL is not for release`);
        }

        core.debug(`Latest Vim release tag ${m[1]} was extracted from redirect`);
        return m[1];
    } catch (e) {
        const err = ensureError(e);
        core.debug(err.stack ?? err.message);
        throw new Error(`${err.message}: Could not get latest release tag from ${url}`, { cause: e });
    }
}

async function installVimAssetOnWindows(file: string, url: string, dirSuffix: string): Promise<string> {
    const tmpDir = await TmpDir.create();
    const dlDir = path.join(tmpDir.path, 'vim-installer');
    await io.mkdirP(dlDir);
    const assetFile = path.join(dlDir, file);
    const destDir = path.join(homedir(), `vim-${dirSuffix}`);

    try {
        core.debug(`Downloading asset at ${url} to ${dlDir}`);
        const response = await fetch(url, { agent: getSystemHttpsProxyAgent(url) });
        if (!response.ok) {
            throw new Error(`Downloading asset failed: ${response.statusText}`);
        }
        const buffer = await response.arrayBuffer();
        await fs.writeFile(assetFile, Buffer.from(buffer), { encoding: null });
        core.debug(`Downloaded installer from ${url} to ${assetFile}`);

        await unzip(assetFile, dlDir, 'windows');

        const vimDir = path.join(dlDir, 'vim'); // Unarchived to 'vim' directory
        core.debug(`Unzipped installer from ${url} to ${vimDir}`);

        await io.mv(vimDir, destDir);
        core.debug(`Vim was installed to ${destDir}`);
    } catch (e) {
        const err = ensureError(e);
        core.debug(err.stack ?? err.message);
        throw new Error(`Could not download and unarchive asset ${url} at ${dlDir}: ${err.message}`, { cause: e });
    } finally {
        await tmpDir.cleanup();
    }

    return destDir;
}

export async function installVimOnWindows(tag: string, version: string, arch: Arch): Promise<Installed> {
    core.debug(`Installing ${version} Vim from tag ${tag} on ${arch} Windows`);

    const ver = tag.slice(1); // Strip 'v' prefix
    // e.g. https://github.com/vim/vim-win32-installer/releases/download/v8.2.0158/gvim_8.2.0158_x64.zip
    const a = arch === 'x86_64' ? 'x64' : 'arm64';
    const url = `https://github.com/vim/vim-win32-installer/releases/download/${tag}/gvim_${ver}_${a}.zip`;
    const file = `gvim_${ver}_${a}.zip`;
    let vimDir;
    try {
        vimDir = await installVimAssetOnWindows(file, url, version);
    } catch (e) {
        if (arch !== 'arm64') {
            throw e;
        }
        const err = ensureError(e);
        core.warning(`Fall back to x86_64 build because downloading Vim for arm64 windows from ${url} failed: ${err}`);
        return installVimOnWindows(tag, version, 'x86_64');
    }
    const executable = exeName('windows');
    const runtimeDir = await getRuntimeDirInVimDir(vimDir);

    // From v9.1.0631, vim.exe and gvim.exe share the same core, so OLE is enabled even in vim.exe.
    // This command registers the vim64.dll as a type library. Without the command, vim.exe will
    // ask the registration with GUI dialog and the process looks hanging. (#37)
    //
    // See: https://github.com/vim/vim/issues/15372
    if (version === 'stable' || version === 'nightly' || !versionIsOlderThan(version, 9, 1, 631)) {
        const bin = path.join(runtimeDir, executable);
        await exec(bin, ['-silent', '-register']);
        core.debug('Registered vim.exe as a type library');
    }

    // vim.exe and gvim.exe are put in the runtime directory (e.g. `vim/vim91/vim.exe`)
    return { executable, binDir: runtimeDir, vimDir };
}

export async function installNightlyVimOnWindows(version: string, arch: Arch): Promise<Installed> {
    const latestTag = await detectLatestWindowsReleaseTag();
    return installVimOnWindows(latestTag, version, arch);
}

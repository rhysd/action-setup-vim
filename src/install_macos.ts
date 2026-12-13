import fs from 'node:fs/promises';
import * as core from '@actions/core';
import type { Installed } from './install.js';
import type { Config } from './config.js';
import { exec } from './shell.js';
import { buildVim } from './vim.js';
import { buildNightlyNeovim, downloadNeovim, downloadStableNeovim } from './neovim.js';

async function brewInstall(pkg: string): Promise<void> {
    await exec('brew', ['update', '--quiet']);
    await exec('brew', ['install', pkg, '--quiet']);
}

async function installVimStable(): Promise<Installed> {
    core.debug('Installing stable Vim on macOS using Homebrew');
    await brewInstall('macvim');
    return {
        executable: 'vim',
        binDir: '/opt/homebrew/bin',
        vimDir: await fs.realpath('/opt/homebrew/opt/macvim/MacVim.app/Contents/Resources/vim'),
    };
}

async function installNeovimStable(): Promise<Installed> {
    core.debug('Installing stable Neovim on macOS using Homebrew');
    await brewInstall('neovim');
    return {
        executable: 'nvim',
        binDir: '/opt/homebrew/bin',
        vimDir: await fs.realpath('/opt/homebrew/opt/neovim/share/nvim'),
    };
}

export async function install(config: Config): Promise<Installed> {
    core.debug(`Installing ${config.neovim ? 'Neovim' : 'Vim'} ${config.version} version on macOS`);
    if (config.version === 'stable' && config.arch === 'arm32') {
        throw new Error(`CPU arch ${config.arch} is not supported by Homebrew`);
    }
    if (config.neovim) {
        switch (config.version) {
            case 'stable':
                if (config.arch === 'x86_64') {
                    // Homebrew no longer builds bottles for Intel Macs.
                    return downloadStableNeovim('macos', config.arch, config.token);
                }
                return installNeovimStable();
            case 'nightly':
                try {
                    return await downloadNeovim(config.version, 'macos', config.arch); // await is necessary to catch error
                } catch (e) {
                    const message = e instanceof Error ? e.message : String(e);
                    core.warning(
                        `Neovim download failure for nightly on macOS: ${message}. Falling back to installing Neovim by building it from source`,
                    );
                    return buildNightlyNeovim('macos');
                }
            default:
                return downloadNeovim(config.version, 'macos', config.arch);
        }
    } else {
        if (config.version === 'stable') {
            if (config.arch === 'x86_64') {
                // Homebrew stopped building bottles for Intel Macs. Building MacVim's LLVM and Rust
                // dependencies exceeded the six-hour CI timeout. This also avoids Python link conflicts (#52).
                // - https://github.com/rhysd/action-setup-vim/issues/52
                // - https://github.com/Homebrew/homebrew-core/pull/248952
                // - https://github.com/actions/runner-images/issues/9966
                core.warning('Homebrew no longer provides MacVim bottles for Intel Macs. Building nightly Vim instead');
                return buildVim('nightly', config.os, config.configureArgs);
            }
            return installVimStable();
        } else {
            return buildVim(config.version, config.os, config.configureArgs);
        }
    }
}

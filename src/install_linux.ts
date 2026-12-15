import * as core from '@actions/core';
import type { Installed } from './install.js';
import type { Config } from './config.js';
import { exec } from './shell.js';
import { buildVim } from './vim.js';
import { downloadNeovim, downloadStableNeovim, installNightlyNeovim } from './neovim.js';

async function installVimStable(): Promise<Installed> {
    core.debug('Installing stable Vim on Linux using apt');
    await exec('sudo', ['apt-get', 'update', '-y', '-q']);
    await exec('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', '-q', 'vim-gtk3']);
    return {
        executable: 'vim',
        binDir: '/usr/bin',
        vimDir: '/usr/share/vim',
    };
}

export async function install(config: Config): Promise<Installed> {
    core.debug(`Installing ${config.neovim ? 'Neovim' : 'Vim'} version '${config.version}' on Linux`);
    if (config.neovim) {
        switch (config.version) {
            case 'stable':
                return downloadStableNeovim('linux', config.arch, config.token);
            case 'nightly':
                return installNightlyNeovim('linux', config.arch);
            default:
                return downloadNeovim(config.version, 'linux', config.arch);
        }
    } else {
        if (config.version === 'stable') {
            return installVimStable();
        } else {
            return buildVim(config.version, config.os, config.configureArgs);
        }
    }
}

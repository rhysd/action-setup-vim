import * as core from '@actions/core';
import type { Installed } from './install.js';
import type { Config } from './config.js';
import { installNightlyVimOnWindows, installVimOnWindows } from './vim.js';
import { downloadNeovim, downloadStableNeovim, installNightlyNeovim } from './neovim.js';

export function install(config: Config): Promise<Installed> {
    core.debug(`Installing ${config.neovim ? 'Neovim' : 'Vim'} ${config.version} version on Windows`);
    if (config.neovim) {
        switch (config.version) {
            case 'stable':
                return downloadStableNeovim('windows', config.arch, config.token);
            case 'nightly':
                return installNightlyNeovim('windows', config.arch);
            default:
                return downloadNeovim(config.version, 'windows', config.arch);
        }
    } else {
        switch (config.version) {
            case 'stable':
                core.debug('Installing stable Vim on Windows');
                core.warning('No stable Vim release is officially provided for Windows. Installing nightly instead');
                return installNightlyVimOnWindows('stable', config.arch);
            case 'nightly':
                return installNightlyVimOnWindows('nightly', config.arch);
            default:
                return installVimOnWindows(config.version, config.version, config.arch);
        }
    }
}

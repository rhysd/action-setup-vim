import { strict as A } from 'node:assert';
import { type install } from '../src/install_macos.js';
import { type Config } from '../src/config.js';
import { ExecStub } from './helper.js';

describe('Installation on macOS', function () {
    const stub = new ExecStub();
    let installMocked: typeof install;

    before(async function () {
        const { install } = await stub.importWithMock('../src/install_macos.js', {
            'fs/promises': {
                realpath(path: string): Promise<string> {
                    return Promise.resolve(path);
                },
            },
        });
        installMocked = install;
    });

    beforeEach(function () {
        stub.reset();
    });

    it('rejects stable Vim and Neovim on arm32', async function () {
        for (const neovim of [false, true]) {
            const config: Config = {
                version: 'stable',
                neovim,
                os: 'macos',
                arch: 'arm32',
                configureArgs: null,
                token: null,
            };
            await A.rejects(() => installMocked(config), /CPU arch arm32 is not supported by Homebrew/);
        }
        A.deepEqual(stub.called, []);
    });

    it('downloads stable Neovim from GitHub Releases on Intel Macs', async function () {
        const expected = { executable: 'nvim', binDir: '/nvim-stable/bin', vimDir: '/nvim-stable/share/nvim' };
        const { install } = await stub.importWithMock('../src/install_macos.js', {
            '../src/neovim.js': {
                async downloadStableNeovim(...args: unknown[]) {
                    A.deepEqual(args, ['macos', 'x86_64', 'dummy-token']);
                    return expected;
                },
            },
        });
        const installed = await install({
            version: 'stable',
            neovim: true,
            os: 'macos',
            arch: 'x86_64',
            configureArgs: null,
            token: 'dummy-token',
        });
        A.equal(installed, expected);
        A.deepEqual(stub.called, []);
    });

    it('installs stable Neovim from Homebrew on Apple Silicon', async function () {
        const config: Config = {
            version: 'stable',
            neovim: true,
            os: 'macos',
            arch: 'arm64',
            configureArgs: null,
            token: null,
        };

        const installed = await installMocked(config);
        A.equal(installed.executable, 'nvim');
        A.equal(installed.binDir, '/opt/homebrew/bin');
        A.equal(installed.vimDir, '/opt/homebrew/opt/neovim/share/nvim');

        A.deepEqual(stub.called[0], ['brew', ['update', '--quiet']]);
        A.deepEqual(stub.called[1], ['brew', ['install', 'neovim', '--quiet']]);
    });

    it('installs stable Vim from Homebrew on Apple Silicon', async function () {
        const config: Config = {
            version: 'stable',
            neovim: false,
            os: 'macos',
            arch: 'arm64',
            configureArgs: null,
            token: null,
        };

        const installed = await installMocked(config);
        A.equal(installed.executable, 'vim');
        A.equal(installed.binDir, '/opt/homebrew/bin');
        A.equal(installed.vimDir, '/opt/homebrew/opt/macvim/MacVim.app/Contents/Resources/vim');

        A.deepEqual(stub.called[0], ['brew', ['update', '--quiet']]);
        A.deepEqual(stub.called[1], ['brew', ['install', 'macvim', '--quiet']]);
        A.equal(stub.called.length, 2);
    });

    it('falls back to nightly when stable Vim is requested on Intel Macs', async function () {
        const expected = { executable: 'vim', binDir: '/vim-nightly/bin', vimDir: '/vim-nightly/share/vim' };
        const warnings: string[] = [];
        const { install } = await stub.importWithMock('../src/install_macos.js', {
            '@actions/core': {
                warning(message: string) {
                    warnings.push(message);
                },
            },
            '../src/vim.js': {
                async buildVim(...args: unknown[]) {
                    A.deepEqual(args, ['nightly', 'macos', '--with-features=huge']);
                    return expected;
                },
            },
        });
        const installed = await install({
            version: 'stable',
            neovim: false,
            os: 'macos',
            arch: 'x86_64',
            configureArgs: '--with-features=huge',
            token: null,
        });
        A.equal(installed, expected);
        A.equal(warnings.length, 1);
        A.match(warnings[0], /nightly/);
        A.deepEqual(stub.called, []);
    });
});

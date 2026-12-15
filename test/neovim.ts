import { strict as A } from 'node:assert';
import * as path from 'node:path';
import process from 'node:process';
import {
    downloadNeovim,
    type downloadStableNeovim,
    type buildNightlyNeovim,
    assetDirName,
    assetFileName,
} from '../src/neovim.js';
import { ExecStub, FetchStub } from './helper.js';

describe('Neovim installation', function () {
    describe('downloadNeovim()', function () {
        it('throws an error when release asset not found', async function () {
            await A.rejects(() => downloadNeovim('v0.4.999', 'linux', 'x86_64'), /Downloading asset failed/);
        });

        it('respects https_proxy environment variable', async function () {
            const saved = process.env;
            try {
                process.env = { ...saved, https_proxy: 'https://localhost:5678' };
                // This promise is rejected because localhost:5678 doesn't serve a https proxy
                await A.rejects(() => downloadNeovim('stable', 'linux', 'x86_64'), /Could not download Neovim release/);
            } finally {
                process.env = saved;
            }
        });

        context('with mocking fetch()', function () {
            let downloadNeovimMocked: typeof downloadNeovim;
            let downloadStableNeovimMocked: typeof downloadStableNeovim;
            const fetchStub = new FetchStub();

            before(async function () {
                const { downloadNeovim, downloadStableNeovim } = await fetchStub.importFetchMocked('../src/neovim.js');
                downloadNeovimMocked = downloadNeovim;
                downloadStableNeovimMocked = downloadStableNeovim;
            });

            beforeEach(function () {
                fetchStub.reset();
            });

            it('throws an error when receiving unsuccessful response', async function () {
                try {
                    const ret = await downloadNeovimMocked('nightly', 'linux', 'x86_64');
                    A.ok(false, `Exception was not thrown: ${JSON.stringify(ret)}`);
                } catch (err) {
                    const msg = (err as Error).message;
                    A.ok(msg.includes('Could not download Neovim release from'), msg);
                    A.ok(msg.includes('check the asset for linux was really uploaded'), msg);
                    // Special message only for nightly build
                    A.ok(msg.includes('Note that some assets are sometimes missing on nightly build'), msg);
                }
            });

            it('fallbacks to the latest version detected from GitHub API', async function () {
                const token = process.env['GITHUB_TOKEN'] ?? null;
                if (token === null) {
                    // eslint-disable-next-line mocha/no-pending-tests -- GitHub API token is necessary
                    this.skip();
                }
                try {
                    const ret = await downloadStableNeovimMocked('linux', 'x86_64', token);
                    A.ok(false, `Exception was not thrown: ${JSON.stringify(ret)}`);
                } catch (e) {
                    const err = e as Error;
                    // Matches to version tag like '/v0.4.4/' as part of download URL in error message
                    // Note: assert.match is not available in Node v12
                    A.ok(/\/v\d+\.\d+\.\d+\//.test(err.message), err.message);
                }
            });

            it('falls back to x86_64 on error on arm64 Windows', async function () {
                await A.rejects(
                    downloadNeovimMocked('nightly', 'windows', 'arm64'),
                    /Could not download Neovim release from/,
                );
                const expected = [
                    'https://github.com/neovim/neovim/releases/download/nightly/nvim-win-arm64.zip',
                    'https://github.com/neovim/neovim/releases/download/nightly/nvim-win64.zip',
                ];
                A.deepStrictEqual(fetchStub.fetchedUrls, expected, `${fetchStub.fetchedUrls}`);
            });
        });
    });

    describe('buildNightlyNeovim()', function () {
        const stub = new ExecStub();
        const commands = new Set(['python3', 'python']);
        let buildNightlyNeovimMocked: typeof buildNightlyNeovim;

        before(async function () {
            const which = (cmd: string) => Promise.resolve(commands.has(cmd) ? cmd : '');
            const { buildNightlyNeovim } = await stub.importWithMock('../src/neovim.js', { '@actions/io': { which } });
            buildNightlyNeovimMocked = buildNightlyNeovim;
        });

        afterEach(function () {
            commands.add('python3');
            commands.add('python');
            stub.reset();
        });

        for (const os of ['linux', 'macos', 'windows'] as const) {
            it(`builds nightly Neovim on ${os}`, async function () {
                const installed = await buildNightlyNeovimMocked(os);
                A.equal(installed.executable, os === 'windows' ? 'nvim.exe' : 'nvim');
                A.ok(installed.binDir.endsWith(path.join('nvim-nightly', 'bin')), installed.binDir);
                const [pip, git, zig] = stub.called;
                A.equal(pip[0], 'python3');
                A.deepEqual(pip[1].slice(0, 4), ['-m', 'pip', 'install', '--target']);
                A.match(pip[1][5], /^ziglang==/);
                A.equal(git[0], 'git');
                A.equal(zig[0], path.join(pip[1][4], 'ziglang', os === 'windows' ? 'zig.exe' : 'zig'));
                const prefix = path.dirname(installed.binDir);
                A.deepEqual(zig[1], ['build', 'install', '-Doptimize=ReleaseSafe', '--prefix', prefix]);
            });
        }

        it('uses python when python3 is unavailable', async function () {
            commands.delete('python3');
            await buildNightlyNeovimMocked('linux');
            A.equal(stub.called[0][0], 'python');
        });

        it('fails before installing Zig when neither Python command is available', async function () {
            commands.clear();
            await A.rejects(() => buildNightlyNeovimMocked('windows'), /Neither python3 nor python was found/);
            A.equal(stub.called.length, 0);
        });
    });

    describe('assetDirName', function () {
        it('returns "Neovim" when Neovim version is earlier than 0.7 on Windows', function () {
            A.equal(assetDirName('v0.6.1', 'windows', 'x86_64'), 'Neovim');
            A.equal(assetDirName('v0.4.3', 'windows', 'x86_64'), 'Neovim');
            A.equal(assetDirName('v0.6.1', 'windows', 'arm64'), 'Neovim');
        });

        it('returns "nvim-win64" when Neovim version is 0.7 or later on Windows', function () {
            A.equal(assetDirName('v0.7.0', 'windows', 'x86_64'), 'nvim-win64');
            A.equal(assetDirName('v0.10.0', 'windows', 'x86_64'), 'nvim-win64');
            A.equal(assetDirName('v1.0.0', 'windows', 'x86_64'), 'nvim-win64');
            A.equal(assetDirName('nightly', 'windows', 'x86_64'), 'nvim-win64');
            A.equal(assetDirName('stable', 'windows', 'x86_64'), 'nvim-win64');
        });

        it('returns "nvim-win-arm64" at Neovim after v0.11.4 on Windows', function () {
            A.equal(assetDirName('v0.11.4', 'windows', 'arm64'), 'nvim-win64');
            A.equal(assetDirName('nightly', 'windows', 'arm64'), 'nvim-win-arm64');
        });

        it('returns "nvim-osx64" when Neovim version is earlier than 0.7.1 on macOS', function () {
            A.equal(assetDirName('v0.7.0', 'macos', 'x86_64'), 'nvim-osx64');
            A.equal(assetDirName('v0.6.1', 'macos', 'x86_64'), 'nvim-osx64');
        });

        it('returns "nvim-macos" when Neovim version is 0.7.1 or later and 0.9.5 or earlier on macOS', function () {
            A.equal(assetDirName('v0.7.1', 'macos', 'x86_64'), 'nvim-macos');
            A.equal(assetDirName('v0.8.0', 'macos', 'x86_64'), 'nvim-macos');
            A.equal(assetDirName('v0.9.5', 'macos', 'x86_64'), 'nvim-macos');
        });

        it('returns "nvim-macos-arm64" or "nvim-macos-x86_64" based on the CPU arch when Neovim version is 0.10.0 later on macOS', function () {
            A.equal(assetDirName('v0.10.0', 'macos', 'x86_64'), 'nvim-macos-x86_64');
            A.equal(assetDirName('v1.0.0', 'macos', 'x86_64'), 'nvim-macos-x86_64');
            A.equal(assetDirName('stable', 'macos', 'x86_64'), 'nvim-macos-x86_64');
            A.equal(assetDirName('nightly', 'macos', 'x86_64'), 'nvim-macos-x86_64');
            A.equal(assetDirName('v0.10.0', 'macos', 'arm64'), 'nvim-macos-arm64');
            A.equal(assetDirName('v1.0.0', 'macos', 'arm64'), 'nvim-macos-arm64');
            A.equal(assetDirName('stable', 'macos', 'arm64'), 'nvim-macos-arm64');
            A.equal(assetDirName('nightly', 'macos', 'arm64'), 'nvim-macos-arm64');
        });

        it('returns "nvim-linux64" when Neovim version is earlier than 0.10.4 on Linux', function () {
            A.equal(assetDirName('v0.10.3', 'linux', 'x86_64'), 'nvim-linux64');
            A.equal(assetDirName('v0.9.5', 'linux', 'x86_64'), 'nvim-linux64');
            A.throws(
                () => assetDirName('v0.10.3', 'linux', 'arm64'),
                /^Error: Linux arm64 has been only supported since Neovim v0\.10\.4/,
            );
            A.throws(
                () => assetDirName('v0.9.5', 'linux', 'arm64'),
                /^Error: Linux arm64 has been only supported since Neovim v0\.10\.4/,
            );
        });

        it('returns "nvim-linux-x86_64" or "nvim-linux-arm64" when Neovim version is earlier than 0.10.4 on Linux', function () {
            A.equal(assetDirName('v0.10.4', 'linux', 'x86_64'), 'nvim-linux-x86_64');
            A.equal(assetDirName('v0.11.0', 'linux', 'x86_64'), 'nvim-linux-x86_64');
            A.equal(assetDirName('v0.10.4', 'linux', 'arm64'), 'nvim-linux-arm64');
            A.equal(assetDirName('v0.11.0', 'linux', 'arm64'), 'nvim-linux-arm64');
            A.equal(assetDirName('stable', 'linux', 'x86_64'), 'nvim-linux-x86_64');
            A.equal(assetDirName('stable', 'linux', 'arm64'), 'nvim-linux-arm64');
        });

        it('throws an error on arm32 Linux', function () {
            A.throws(() => assetDirName('v0.10.3', 'linux', 'arm32'), /^Error: Unsupported CPU architecture/);
            A.throws(() => assetDirName('stable', 'linux', 'arm32'), /^Error: Unsupported CPU architecture/);
        });
    });

    describe('assetFileName', function () {
        it('returns asset file name following the Neovim version and CPU arch on Linux', function () {
            A.equal(assetFileName('v0.10.3', 'linux', 'x86_64'), 'nvim-linux64.tar.gz');
            A.equal(assetFileName('v0.10.4', 'linux', 'x86_64'), 'nvim-linux-x86_64.tar.gz');
            A.equal(assetFileName('v0.10.4', 'linux', 'arm64'), 'nvim-linux-arm64.tar.gz');
        });

        it('returns asset file name following the Neovim version and CPU arch on macOS', function () {
            A.equal(assetFileName('v0.7.0', 'macos', 'x86_64'), 'nvim-macos.tar.gz');
            A.equal(assetFileName('v0.7.1', 'macos', 'x86_64'), 'nvim-macos.tar.gz');
            A.equal(assetFileName('v0.10.4', 'macos', 'x86_64'), 'nvim-macos-x86_64.tar.gz');
            A.equal(assetFileName('v0.10.4', 'macos', 'arm64'), 'nvim-macos-arm64.tar.gz');
        });

        it('returns asset file name following the Neovim version and CPU arch on Windows', function () {
            A.equal(assetFileName('v0.11.4', 'windows', 'x86_64'), 'nvim-win64.zip');
            A.equal(assetFileName('nightly', 'windows', 'x86_64'), 'nvim-win64.zip');
            A.equal(assetFileName('v0.11.4', 'windows', 'arm64'), 'nvim-win64.zip'); // arm64 build is not released yet
            A.equal(assetFileName('nightly', 'windows', 'arm64'), 'nvim-win-arm64.zip');
        });
    });
});

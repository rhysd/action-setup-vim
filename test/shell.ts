import { strict as A } from 'node:assert';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import esmock from 'esmock';
import { type exec } from '../src/shell.js';

class ExecSpy {
    public called: any[] = [];
    public exitCode = 0;

    async mockedExec(cmd: string, args: string[], opts?: any): Promise<number> {
        this.called = [cmd, args, opts];
        opts.listeners.stdout(Buffer.from('this is stdout'));
        opts.listeners.stderr(Buffer.from('this is stderr'));
        return Promise.resolve(this.exitCode);
    }

    reset(): void {
        this.called = [];
        this.exitCode = 0;
    }

    mockedImport(platform?: NodeJS.Platform): Promise<typeof import('../src/shell.js')> {
        const mocks: Record<string, unknown> = {
            '@actions/exec': {
                exec: this.mockedExec.bind(this),
            },
        };
        if (platform !== undefined) {
            // `process.env` is a getter on the real `process` object, so it must be copied explicitly
            mocks['node:process'] = { default: { ...process, env: process.env, platform } };
        }
        return esmock('../src/shell.js', {}, mocks);
    }
}

describe('shell', function () {
    // let unzip: (file: string, cwd: string) => Promise<void>;
    const spy = new ExecSpy();
    const savedDebugEnv = process.env['RUNNER_DEBUG'];

    after(function () {
        process.env['RUNNER_DEBUG'] = savedDebugEnv;
    });

    afterEach(function () {
        spy.reset();
    });

    describe('exec()', function () {
        let execMocked: typeof exec;

        before(async function () {
            const { exec } = await spy.mockedImport();
            execMocked = exec;
        });

        afterEach(function () {
            delete process.env['INPUT_THIS_IS_TEST'];
            delete process.env['WOOOO_THIS_IS_TEST'];
        });

        it('returns stdout of given command execution', async function () {
            const out = await execMocked('test', ['--foo', '-b', 'piyo']);
            A.equal(out, 'this is stdout');
            const [cmd, args] = spy.called;
            A.equal(cmd, 'test');
            A.deepEqual(args, ['--foo', '-b', 'piyo']);
        });

        it('throws an error when command fails', async function () {
            spy.exitCode = 1;
            await A.rejects(() => execMocked('test', []), {
                message: /exited non-zero status 1: this is stderr/,
            });
        });

        it('sets cwd', async function () {
            const cwd = '/path/to/cwd';
            await execMocked('test', [], { cwd });
            const [, , opts] = spy.called;
            A.equal(opts.cwd, cwd);
        });

        it('sets env', async function () {
            const v = 'this is env var';
            await execMocked('test', [], { env: { THIS_IS_TEST: v } });
            const [, , opts] = spy.called;
            A.equal(opts.env['THIS_IS_TEST'], v);
        });

        it('propagates outer env', async function () {
            process.env['WOOOO_THIS_IS_TEST'] = 'hello';
            await execMocked('test', []);
            const [, , opts] = spy.called;
            A.equal(opts.env['WOOOO_THIS_IS_TEST'], 'hello');
        });

        it('filters input env vars', async function () {
            process.env['INPUT_THIS_IS_TEST'] = 'hello';
            await execMocked('test', []);
            const [, , opts] = spy.called;
            A.equal(opts.env['INPUT_THIS_IS_TEST'], undefined);
        });
    });

    describe('unzip()', function () {
        it('runs `unzip` command with given working directory', async function () {
            delete process.env['RUNNER_DEBUG'];
            const { unzip } = await spy.mockedImport('linux');

            const file = '/path/to/file.zip';
            const cwd = '/path/to/cwd';
            await unzip(file, cwd);
            const [cmd, args, opts] = spy.called;
            A.equal(cmd, 'unzip');
            A.deepEqual(args, ['-q', file]);
            A.equal(opts?.cwd, cwd);
        });

        it('removes `-q` option when RUNNER_DEBUG environment variable is set', async function () {
            process.env['RUNNER_DEBUG'] = 'true';
            const { unzip } = await spy.mockedImport('linux');

            const file = '/path/to/file.zip';
            const cwd = '/path/to/cwd';
            await unzip(file, cwd);
            const [cmd, args, opts] = spy.called;
            A.equal(cmd, 'unzip');
            A.deepEqual(args, [file]);
            A.equal(opts?.cwd, cwd);
        });

        describe('on Windows', function () {
            const savedSystemRoot = process.env['SystemRoot'];

            beforeEach(function () {
                process.env['SystemRoot'] = 'D:\\Windows';
            });

            afterEach(function () {
                if (savedSystemRoot === undefined) {
                    delete process.env['SystemRoot'];
                } else {
                    process.env['SystemRoot'] = savedSystemRoot;
                }
            });

            it('runs `tar.exe` in System32 instead of `unzip` command', async function () {
                delete process.env['RUNNER_DEBUG'];
                const { unzip } = await spy.mockedImport('win32');

                const file = 'C:\\path\\to\\file.zip';
                const cwd = 'C:\\path\\to\\cwd';
                await unzip(file, cwd);
                const [cmd, args, opts] = spy.called;
                A.equal(cmd, 'D:\\Windows\\System32\\tar.exe');
                A.deepEqual(args, ['-xf', file]);
                A.equal(opts?.cwd, cwd);
            });

            it('adds `-v` option when RUNNER_DEBUG environment variable is set', async function () {
                process.env['RUNNER_DEBUG'] = 'true';
                const { unzip } = await spy.mockedImport('win32');

                const file = 'C:\\path\\to\\file.zip';
                await unzip(file, 'C:\\path\\to\\cwd');
                const [cmd, args] = spy.called;
                A.equal(cmd, 'D:\\Windows\\System32\\tar.exe');
                A.deepEqual(args, ['-xvf', file]);
            });

            it('falls back to C:\\Windows when SystemRoot environment variable is not set', async function () {
                delete process.env['RUNNER_DEBUG'];
                delete process.env['SystemRoot'];
                const { unzip } = await spy.mockedImport('win32');

                await unzip('C:\\path\\to\\file.zip', 'C:\\path\\to\\cwd');
                const [cmd] = spy.called;
                A.equal(cmd, 'C:\\Windows\\System32\\tar.exe');
            });
        });
    });
});

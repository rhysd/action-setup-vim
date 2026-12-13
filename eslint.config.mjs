// @ts-check

import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import parser from '@babel/eslint-parser';
import mocha from 'eslint-plugin-mocha';
import n from 'eslint-plugin-n';
import prettier from 'eslint-config-prettier/flat';

export default defineConfig(
    eslint.configs.recommended,
    n.configs['flat/recommended'],
    {
        files: ['**/*.ts'],
        // TypeScript checks declarations and unused variables, including type-only imports.
        rules: {
            'no-undef': 'off',
            'no-unused-vars': 'off',
        },
        languageOptions: {
            parser,
            parserOptions: {
                requireConfigFile: false,
                babelOptions: {
                    parserOpts: { plugins: ['typescript'] },
                },
            },
        },
    },
    {
        rules: {
            'prefer-spread': 'off',
            'n/no-missing-import': 'off',
            eqeqeq: 'error',
            'no-console': 'error',
            'n/handle-callback-err': 'error',
            'n/prefer-promises/fs': 'error',
            'n/prefer-global/buffer': ['error', 'never'],
            'n/prefer-global/process': ['error', 'never'],
            'n/prefer-node-protocol': 'error',
            'n/no-sync': 'error',
        },
    },
    {
        files: ['scripts/*.ts'],
        rules: {
            'n/no-sync': 'off',
            'no-console': 'off',
        },
    },
    {
        files: ['test/*.ts'],
        ...mocha.configs.recommended,
    },
    {
        files: ['test/*.ts'],
        rules: {
            'mocha/no-setup-in-suite': 'off',
            'mocha/no-hooks-for-single-child': 'off',
            'mocha/max-top-level-suites': 'off',
            'mocha/consistent-spacing-between-blocks': 'off', // Conflict with prettier
            'mocha/no-exclusive-tests': 'error',
            'mocha/no-pending-tests': 'error',
            'mocha/no-root-hooks': 'error',
            'mocha/consistent-interface': 'error',
        },
    },
    {
        files: ['eslint.config.mjs'],
        rules: {
            'n/no-extraneous-import': 'off',
        },
    },
    prettier,
);
